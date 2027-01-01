import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildHome } from './fixtures/build-home.js';
import { runCcusage, redactHome } from '../src/core/ccusage.js';
import { collectSnapshot } from '../src/core/snapshot.js';
import { ccusageProvider, projectLabel } from '../src/core/providers/ccusage.js';
import { activity, filterRows, history, periodKey, rangeDates, totals } from '../src/core/aggregate.js';
import { buildCsv, buildExport, csvCell } from '../src/core/export.js';
import { formatCost, formatTokens, formatTotalCost } from '../src/core/format.js';
import { SOURCES, vendorOf } from '../src/core/catalog.js';

let home, env, snap;
const tree = (dir) => readdirSync(dir, { recursive: true }).map(String).sort().map((f) => {
  const p = join(dir, f), s = statSync(p);
  return s.isFile() ? `${f}:${s.mtimeMs}:${createHash('sha256').update(readFileSync(p)).digest('hex')}` : f;
});
before(async () => {
  home = mkdtempSync(join(tmpdir(), 'usage-test-'));
  buildHome(home);
  env = { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, USERPROFILE: home, HOME: home, APPDATA: join(home, 'AppData/Roaming'), LOCALAPPDATA: join(home, 'AppData/Local') };
  snap = await collectSnapshot({ env, timezone: 'UTC', now: new Date('2026-02-03T12:00:00Z') });
});
after(() => rmSync(home, { recursive: true, force: true }));

test('counts each fixture message once, including duplicates across files', () => {
  const by = (s) => totals(filterRows(snap.rows, { sources: [s] }));
  assert.equal(by('claude').total, 6885);
  assert.equal(by('codex').total, 3500);
  assert.equal(by('gemini').total, 1368);
  assert.equal(by('opencode').total, 1555);
  assert.equal(totals(snap.rows).total, 13308);
});

test('daily, weekly, and monthly history match ccusage independently', async () => {
  const { json } = await runCcusage(['daily', '--sections', 'daily,weekly,monthly'], { env, timezone: 'UTC' });
  for (const p of ['daily', 'weekly', 'monthly']) {
    const mine = history(snap.rows, p);
    assert.deepEqual(mine.map((h) => [h.key, h.total]), json[p].map((r) => [r.period, r.totalTokens]));
    mine.forEach((h, i) => assert.ok(Math.abs((h.cost ?? 0) - json[p][i].totalCost) < 1e-9));
  }
});

test('ignores stored costs and never shows an unknown price as free', () => {
  assert.ok(totals(snap.rows).cost < 1, 'the stored $99 in the fixture must not be used');
  const mystery = filterRows(snap.rows, { models: ['mystery-model-9000'] });
  assert.equal(mystery[0].cost, null);
  assert.equal(totals(mystery).cost, null);
  assert.equal(totals(snap.rows).unpricedTokens, 770);
});

test('keeps reasoning tokens that ccusage does not assign to a model', () => {
  assert.equal(totals(filterRows(snap.rows, { sources: ['gemini'] })).other, 48);
  assert.equal(totals(filterRows(snap.rows, { sources: ['opencode'] })).other, 25);
});

test('project rows reconcile with the tool total', () => {
  assert.equal(totals(snap.projectRows).total, totals(filterRows(snap.rows, { sources: ['claude'] })).total);
  assert.deepEqual(snap.sources.filter((s) => s.projects).map((s) => s.id), ['claude']);
});

test('no prompt text or home path reaches the snapshot', () => {
  const text = JSON.stringify(snap);
  assert.ok(!text.includes('SECRET-PROMPT-MARKER'));
  assert.ok(!text.includes(JSON.stringify(home).slice(1, -1)));
});

test('reading leaves provider records untouched', async () => {
  const beforeTree = tree(home);
  await collectSnapshot({ env, timezone: 'UTC' });
  assert.deepEqual(tree(home), beforeTree);
});

test('each step of a read is reported once, in order, and only when it happens', async () => {
  const real = [];
  await collectSnapshot({ env, timezone: 'UTC', onStep: (s) => real.push(s) });
  assert.deepEqual(real.filter((s) => s !== 'codex'), ['check', 'read', 'prepare']);

  const steps = async ({ refused, broken, forks, guess } = {}, listen = () => {}) => {
    const usage = { inputTokens: 5, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, totalTokens: 5 };
    const unified = guess ? [{ period: '2026-03-01', agents: [{ agent: 'codex', ...usage, modelBreakdowns: [{ modelName: 'gpt-5', ...usage, cost: 1 }] }] }] : [];
    const codex = guess ? [{ date: '2026-03-01', models: { 'gpt-5': { ...usage, isFallback: true } } }] : [];
    const seen = [], run = async ([a, b], { onStart } = {}) => {
      if (refused) throw new Error('refused'); // As when the program file is missing or changed: it never starts.
      onStart?.();
      if (broken) throw new Error('broken');
      if (a === 'claude') { await new Promise((r) => setTimeout(r, 30)); seen.push('(projects read)'); return { json: { projects: {} }, warnings: [] }; }
      return { json: a === 'daily' ? { daily: unified } : b === 'daily' ? { daily: codex } : { sessions: [] }, warnings: forks && a === 'daily' ? ['parent rollout for 1 forked session'] : [] };
    };
    const provider = { ...ccusageProvider, collect: (options) => ccusageProvider.collect({ ...options, run }) };
    const error = await collectSnapshot({ env, timezone: 'UTC', providers: [provider], onStep: (s) => { seen.push(s); listen(s); } }).then(() => null, (e) => e.message);
    return [seen.join(), error];
  };
  assert.deepEqual(await steps(), ['check,read,(projects read),prepare', null]);
  for (const codex of [{ forks: true }, { guess: true }]) assert.deepEqual(await steps(codex), ['check,read,(projects read),codex,prepare', null]);
  assert.deepEqual(await steps({ guess: true }, () => { throw new Error('listener'); }), ['check,read,(projects read),codex,prepare', null]);
  assert.deepEqual(await steps({ refused: true }), ['check', 'refused']);
  assert.deepEqual(await steps({ broken: true }), ['check,read', 'broken']);
});

test('reading is not reported when the engine is missing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'usage-no-engine-'));
  try {
    cpSync(new URL('../src/core', import.meta.url), join(dir, 'src/core'), { recursive: true });
    cpSync(new URL('../package.json', import.meta.url), join(dir, 'package.json'));
    const copy = await import(pathToFileURL(join(dir, 'src/core/ccusage.js')).href);
    let started = false;
    await assert.rejects(copy.runCcusage(['daily'], { env, onStart: () => { started = true; } }), { code: 'ENGINE_MISSING' });
    assert.equal(started, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an empty home is reported as no data, not an error', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'usage-empty-'));
  try {
    const s = await collectSnapshot({ env: { ...env, USERPROFILE: empty, HOME: empty, APPDATA: empty, LOCALAPPDATA: empty }, timezone: 'UTC' });
    assert.equal(s.rows.length, 0);
    assert.ok(s.sources.every((x) => x.status === 'no-data'));
  } finally { rmSync(empty, { recursive: true, force: true }); }
});

test('providers cannot claim the same source or return invalid rows', async () => {
  const row = { date: '2026-01-01', source: 'x', model: 'm', input: 1, output: 0, cacheRead: 0, cacheWrite: 0, other: 0, total: 1, cost: null, costStatus: 'unpriced' };
  const p = (id, r = row) => ({ id, name: id, version: '1', sources: ['x'], collect: async () => ({ rows: [r], projectRows: [], projectSources: [], warnings: [] }) });
  await assert.rejects(collectSnapshot({ providers: [p('a'), p('b')] }), /counted twice/);
  await assert.rejects(collectSnapshot({ providers: [p('a', { ...row, total: 5 })] }), /does not match/);
  await assert.rejects(collectSnapshot({ providers: [p('a', { ...row, date: '2026-02-30' })] }), /real/);
  await assert.rejects(collectSnapshot({ providers: [p('a', { ...row, cost: 0 })] }), /null, not 0/);
  await assert.rejects(collectSnapshot({ providers: [p('a', { ...row, project: 'secret' })] }), /Only project rows/);
  assert.equal((await collectSnapshot({ providers: [p('a')] })).rows.length, 1);
});

test('one failing provider does not hide the others', async () => {
  const good = { id: 'g', name: 'g', version: '1', sources: ['x'], collect: async () => ({ rows: [], projectRows: [], projectSources: [], warnings: [] }) };
  const bad = { id: 'b', name: 'b', version: '1', sources: ['y'], collect: async () => { throw new Error('nope'); } };
  const s = await collectSnapshot({ providers: [good, bad] });
  assert.equal(s.sources.find((x) => x.id === 'y').status, 'error');
});

test('period, range, and streak boundaries', () => {
  assert.equal(periodKey('2026-01-01', 'weekly'), '2025-12-29');
  assert.equal(periodKey('2026-01-05', 'weekly'), '2026-01-05');
  assert.equal(periodKey('2026-01-04', 'weekly'), '2025-12-29');
  assert.deepEqual(rangeDates('7d', '2026-03-02'), { since: '2026-02-24', until: '2026-03-02' });
  const rows = ['2026-02-27', '2026-02-28', '2026-03-01'].map((date) => ({ date, total: 1, input: 1, output: 0, cacheRead: 0, cacheWrite: 0, other: 0, cost: 0, costStatus: 'priced' }));
  assert.equal(activity(rows, '2026-03-02').currentStreak, 3);
  assert.equal(activity(rows, '2026-03-03').currentStreak, 0);
  assert.equal(activity(rows, '2026-03-03').longestStreak, 3);
});

test('exports omit projects by default and neutralize spreadsheet formulas', () => {
  assert.equal(buildExport(snap).projects, undefined);
  assert.ok(!buildCsv(snap).includes('alpha'));
  assert.ok(buildCsv(snap, { includeProjects: true }).includes('alpha'));
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('a"b,c'), '"a""b,c"');
  assert.equal(csvCell('a\u001b[31mb'), 'a[31mb');
  assert.equal(buildExport(snap).totals.total, 13308);
});

test('mixed and unattributed groups never show a misleading zero cost', () => {
  const free = totals(snap.rows.filter((r) => r.model === null));
  assert.equal(free.cost, null);
  assert.equal(formatTotalCost(free), 'In model costs');
  assert.equal(formatTotalCost(totals(filterRows(snap.rows, { vendors: ['Unknown'] }))), 'Unavailable');
});

test('every ccusage tool has a display name', () => {
  assert.deepEqual(ccusageProvider.sources.filter((s) => !Object.hasOwn(SOURCES, s)), []);
});

test('labels and formatting', () => {
  assert.equal(projectLabel('c--Users-Jo-Desktop-app', 'C:\\Users\\Jo'), 'Desktop-app');
  assert.equal(projectLabel('C--work-alpha', 'C:\\Users\\Jo'), 'C--work-alpha');
  assert.equal(redactHome('at C:\\Users\\Jo\\x and C:/Users/Jo/y', 'C:\\Users\\Jo'), 'at ~\\x and ~/y');
  assert.equal(formatTokens(999), '999');
  assert.equal(formatTokens(1500), '1.5K');
  assert.equal(formatTokens(999_999), '1.0M');
  assert.equal(formatTokens(2_851_051_884), '2.9B');
  assert.equal(formatCost(null), 'Unavailable');
  assert.equal(formatCost(0.001), '<$0.01');
  assert.equal(vendorOf('gpt-6.3-astra'), 'OpenAI');
  assert.equal(vendorOf('mystery-model-9000'), 'Unknown');
});
