import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHome } from './fixtures/build-home.js';
import { BRAND } from '../src/core/brand.js';
import { breakdown, filterRows, history, totals } from '../src/core/aggregate.js';
import { buildCsv } from '../src/core/export.js';
import { collectSnapshot } from '../src/core/snapshot.js';
import { run } from '../src/cli/run.js';
import { textWidth } from '../src/cli/render.js';

const MAIN = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const REPORTS = ['summary', 'daily', 'weekly', 'monthly', 'all', 'models', 'providers', 'tools', 'projects', 'sources'];
const WITH_RANGE = REPORTS.filter((c) => !['all', 'sources'].includes(c));
const everything = (c) => (WITH_RANGE.includes(c) ? [c, '--range', 'all'] : [c]);

let dir, home, hostile, empty, snap, emptySnap;
const SKIPPED = 'Warning: OpenCode: skipped 1 input (invalid data)\n'; // the fixture has one truncated OpenCode record
const envFor = (h) => ({ SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR, PATH: process.env.PATH, TZ: 'UTC', USERPROFILE: h, HOME: h, APPDATA: join(h, 'AppData/Roaming'), LOCALAPPDATA: join(h, 'AppData/Local') });

const cli = (args, { from = home, env = {} } = {}) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [MAIN, ...args], { cwd: dir, env: { ...envFor(from), ...env } });
  let out = '', err = '';
  child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
  child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
  child.on('error', reject).on('close', (code) => resolve({ code, out, err }));
});
/** Runs in this process on a collected snapshot, for checks that only concern rendering. */
const local = async (args, { snapshot = snap, env = {}, columns, isTTY = false } = {}) => {
  let out = '', err = '';
  const code = await run(args, { env, stdout: { isTTY, columns, write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } }, collect: async () => snapshot });
  return { code, out, err };
};
const json = async (args, options) => {
  const r = await cli([...args, '--json'], options);
  assert.equal(r.code, 0, r.err);
  return { ...r, data: JSON.parse(r.out) };
};
// Expected JSON shape, written out rather than imported: unrecorded types are null.
const priced = ({ key, cost, unrecorded, ...t }) => ({ ...t, ...(unrecorded.includes('cacheWrite') ? { cacheWrite: null } : {}), costUSD: cost });
const visible = (text) => text.split('\n').map(textWidth);

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'usage-cli-'));
  [home, hostile, empty] = ['home', 'hostile', 'empty'].map((n) => { const p = join(dir, n); mkdirSync(p); return p; });
  buildHome(home);
  buildHome(hostile);
  appendFileSync(join(hostile, '.claude/projects/C--work-alpha/s1.jsonl'), `${JSON.stringify({
    type: 'assistant', timestamp: '2026-01-09T12:00:00.000Z', requestId: 'req_x',
    message: { id: 'msg_x', role: 'assistant', model: 'evil\u001b[31m\u001b]0;owned\u0007\u009b2J\u202e\rname', usage: { input_tokens: 5, output_tokens: 5 } },
  })}\n`);
  snap = await collectSnapshot({ env: envFor(home), timezone: 'UTC' });
  emptySnap = await collectSnapshot({ env: envFor(empty), timezone: 'UTC' });
});
after(() => rmSync(dir, { recursive: true, force: true }));

describe('cli', { concurrency: 8 }, () => {
  test('JSON totals agree with the core for every report', async () => {
    const results = Object.fromEntries(await Promise.all(REPORTS.map(async (c) => [c, await json(everything(c))])));
    for (const c of REPORTS) {
      assert.equal(results[c].err, SKIPPED, c);
      assert.equal(results[c].data.command, c);
      if (!['projects', 'sources'].includes(c)) assert.deepEqual(results[c].data.totals, priced(totals(snap.rows)), c);
    }
    for (const p of ['daily', 'weekly', 'monthly', 'all']) {
      assert.deepEqual(results[p].data.history, history(snap.rows, p).map((h) => ({ period: h.key, ...priced(h) })));
    }
    for (const [c, field] of [['models', 'model'], ['providers', 'vendor']]) {
      assert.deepEqual(results[c].data[c], breakdown(snap.rows, field).map((g) => ({ name: g.key, ...priced(g) })));
    }
    assert.deepEqual(results.tools.data.tools.map((t) => [t.id, t.total]), breakdown(snap.rows, 'source').map((g) => [g.key, g.total]));
    assert.deepEqual(results.projects.data.totals, priced(totals(snap.projectRows)));
    assert.deepEqual(results.projects.data.unavailableFor.sort(), ['Codex', 'Gemini CLI', 'OpenCode']);
    assert.deepEqual(results.sources.data.sources.map((s) => [s.id, s.status]), ['claude', 'codex', 'gemini', 'opencode'].map((id) => [id, 'active']));
    assert.equal(results.summary.data.activity.activeDays, history(snap.rows, 'daily').length);
  });

  test('running without a command shows the summary', async () => {
    assert.equal((await json(['--range', 'all'])).data.command, 'summary');
  });

  test('filters by date, tool, and model', async () => {
    const [dates, tools, model] = await Promise.all([
      json(['daily', '--since', '2026-01-06', '--until', '2026-01-07']),
      json(['tools', '--range', 'all', '--tool', 'codex,Gemini', '--tool', 'codex']),
      json(['models', '--range', 'all', '--model', 'GPT-5']),
    ]);
    assert.deepEqual(dates.data.totals, priced(totals(filterRows(snap.rows, { since: '2026-01-06', until: '2026-01-07' }))));
    assert.deepEqual(dates.data.range, { name: 'custom', since: '2026-01-06', until: '2026-01-07' });
    assert.deepEqual(tools.data.filter.tools, ['codex', 'gemini']);
    assert.equal(tools.data.totals.total, 4868);
    assert.deepEqual(model.data.totals, priced(totals(filterRows(snap.rows, { models: ['gpt-5'] }))));
    assert.match(model.err, /could not be attributed/);
  });

  test('every view with a cost labels it as an estimate', async () => {
    for (const r of await Promise.all(REPORTS.filter((c) => c !== 'sources').map((c) => cli(everything(c))))) {
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /Est\. cost/);
      assert.match(r.out.replaceAll('\n', ' '), /API-equivalent estimate at published token prices, not subscription spending/);
      assert.ok(!r.out.includes('\x1b'), 'piped output has no color codes');
    }
  });

  test('unknown prices are shown as unavailable, never as free', async () => {
    const [models, providers, summary] = await Promise.all(['models', 'providers', 'summary'].map((c) => cli(everything(c), { env: { COLUMNS: '120' } })));
    assert.match(models.out, /mystery-model-9000 .*Unavailable/);
    assert.match(models.out, /Not attributed to a model .* -\n/);
    assert.match(providers.out, /Unknown .*Unavailable/);
    assert.match(summary.out, /Est\. cost +≥ \$/);
    for (const r of [models, providers, summary]) assert.ok(!r.out.includes('$0.00'));
  });

  test('projects are plainly unavailable for other tools', async () => {
    const [text, data] = await Promise.all([cli(['projects', '--range', 'all', '--tool', 'codex']), json(['projects', '--range', 'all', '--tool', 'codex'])]);
    assert.equal(text.code, 0);
    assert.match(text.out, /unavailable for Codex/);
    assert.equal(data.data.projects, null);
    assert.equal(data.data.totals, null);
  });

  test('output fits narrow and wide terminals', async () => {
    await Promise.all([40, 60, 80, 120].flatMap((width) => REPORTS.map(async (c) => {
      const r = await local(everything(c), { env: { COLUMNS: String(width) } });
      const widest = Math.max(...visible(r.out));
      assert.ok(widest <= width, `${c} is ${widest} wide at ${width}`);
      if (c !== 'sources' && c !== 'summary' && width >= 60) assert.match(r.out, /Total/);
    })));
    for (const topic of [[], ['card'], ['export']]) assert.ok(Math.max(...visible((await local(['help', ...topic])).out)) <= 80);
  });

  test('strips terminal control characters from names', async () => {
    const [text, data, csv] = await Promise.all([
      cli(['models', '--range', 'all'], { from: hostile }), json(['models', '--range', 'all'], { from: hostile }), cli(['export', '--format', 'csv'], { from: hostile }),
    ]);
    assert.match(text.out, /Unknown model/);
    for (const r of [text, data, csv]) assert.doesNotMatch(r.out, /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f-\u009f]/);
    for (const r of [text, data]) assert.doesNotMatch(r.out, /[\r\u202e]/);
    assert.ok(data.data.models.some((m) => m.name === 'Unknown model'), 'a name that cannot be a model gets a safe label');
  });

  test('empty states explain what to do', async () => {
    const all = await Promise.all(REPORTS.map(async (c) => [c, await local([c], { snapshot: emptySnap })]));
    for (const [c, r] of all) {
      assert.equal(r.code, 0);
      assert.match(r.out, c === 'sources' ? /No records found/ : /No usage records found/);
      assert.ok(!r.out.includes('$'));
    }
    const [spawned, today, data, csv] = await Promise.all([cli([], { from: empty }), cli(['daily', '--since', '2025-01-01', '--until', '2025-01-02']), json(['summary'], { from: empty }), cli(['export', '--format', 'csv'], { from: empty })]);
    assert.match(spawned.out, /No usage records found/);
    assert.match(today.out, /most recent usage was on 2026-02-02/);
    assert.equal(data.data.totals.total, 0);
    assert.equal(csv.out.trim().split('\n').length, 1);
    assert.match(csv.err, /no rows/);
  });

  test('incorrect usage exits 2 with a helpful message', async () => {
    const cases = [
      [['dailly'], /Did you mean "daily"/], [['--rnge', '7d'], /Did you mean "--range"/], [['--range', 'week'], /Unknown range/], [['--range'], /argument missing/],
      [['--tool', 'claude-code'], /Did you mean "claude"/], [['--tool', ''], /needs a value/], [['--tool', 'constructor'], /Unknown tool/],
      [['--since', '2026-02-30'], /real date/], [['--until', '2026-1-1'], /real date/], [['--since', '2026-13-01'], /real date/],
      [['--since', '2026-02-02', '--until', '2026-02-01'], /is after/], [['--range', '7d', '--since', '2026-01-01'], /not both/],
      [['daily', 'extra'], /Unexpected argument/], [['daily', '--theme', 'dark'], /does not apply/], [['all', '--range', '7d'], /all time/],
      [['export', '--format', 'xml'], /Unknown format/], [['export', '--format', 'csv', '--period', 'weekly'], /one line per day/], [['export', '--force'], /--output/],
      [['card', '--theme', 'nope'], /theme/], [['card', '--stats', 'nope'], /statistic/], [['card', '--color', 'red'], /accent=#/], [['card', '--json'], /--list/],
      [['bad\u001b[31m'], /Unknown command "bad"/],
    ];
    await Promise.all(cases.map(async ([args, message]) => {
      const r = await cli(args);
      assert.equal(r.code, 2, `${args.join(' ')}: ${r.err}`);
      assert.match(r.err, message);
      assert.equal(r.out, '');
      assert.doesNotMatch(r.err, /\n\s+at |\x1b/);
    }));
  });

  test('help and version', async () => {
    const [help, flag, card, version] = await Promise.all([cli(['help']), cli(['daily', '--help']), cli(['card', '-h']), cli(['--version'])]);
    for (const c of [...REPORTS, 'export', 'card']) assert.match(help.out, new RegExp(`^  ${c} `, 'm'));
    assert.equal(flag.out, help.out);
    assert.match(card.out, /--layout/);
    assert.equal(version.out, `${BRAND.cli} ${BRAND.version}\n`);
  });

  test('exports match the core and never overwrite without --force', async () => {
    const file = join(dir, 'out.csv');
    const first = await cli(['export', '-o', file]);
    assert.equal(first.code, 0, first.err);
    assert.equal(readFileSync(file, 'utf8'), buildCsv(snap));
    writeFileSync(file, 'mine');
    const refused = await cli(['export', '-o', file]);
    assert.equal(refused.code, 1);
    assert.match(refused.err, /already exists.*--force/);
    assert.equal(readFileSync(file, 'utf8'), 'mine');
    assert.equal((await cli(['export', '-o', file, '--force'])).code, 0);
    assert.equal(readFileSync(file, 'utf8'), buildCsv(snap));
    const [folder, missing] = await Promise.all([cli(['export', '-o', home, '--force']), cli(['export', '-o', join(dir, 'none', 'x.json')])]);
    assert.match(folder.err, /is a folder/);
    assert.match(missing.err, /folder does not exist/);
    assert.deepEqual([folder.code, missing.code], [1, 1]);
    assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.tmp')), []);
  });

  test('exports leave project names out unless asked', async () => {
    const [plain, monthly, withProjects, csv] = await Promise.all([
      cli(['export']), cli(['export', '--period', 'monthly', '--since', '2026-02-01']), cli(['export', '--include-projects']), cli(['export', '--include-projects', '--format', 'csv']),
    ]);
    assert.ok(!plain.out.includes('alpha'));
    assert.equal(JSON.parse(plain.out).totals.total, 13308);
    assert.deepEqual(JSON.parse(monthly.out).history.map((h) => [h.period, h.total]), [['2026-02', 770]]);
    assert.equal(JSON.parse(withProjects.out).projects.length, 2);
    assert.match(csv.out, /alpha/);
    assert.match(csv.err, /leaves out all usage from .*Codex/);
  });

  test('creates cards and lists their options', async () => {
    const file = join(dir, 'card.svg');
    const [made, list, piped] = await Promise.all([
      cli(['card', '-o', file, '--range', 'all', '--title', 'A <b> & c', '--stats', 'totalTokens,output', '--color', 'accent=#ff0000', '--hide-border', '--hide-date', '--hide-branding']),
      json(['card', '--list']), cli(['card', '--range', 'all', '--tool', 'codex']),
    ]);
    assert.equal(made.code, 0, made.err);
    const svg = readFileSync(file, 'utf8');
    assert.match(svg, /^<svg[\s\S]*<\/svg>\s*$/);
    assert.ok(svg.includes('A &lt;b&gt; &amp; c') && svg.includes('13.3K'));
    assert.match(piped.out, /^<svg[\s\S]*3\.5K/);
    for (const k of ['themes', 'layouts', 'stats']) assert.ok(list.data[k].length > 0 && list.data[k].every((x) => x.id && x.name));
    assert.equal((await cli(['card', '-o', file])).code, 1, 'refuses to overwrite');
  });

  test('warns when another home folder is used, without spoiling JSON', async () => {
    const r = await json(['summary', '--range', 'all'], { from: empty, env: { USAGEWELL_DATA_HOME: home } });
    assert.match(r.err, /USAGEWELL_DATA_HOME/);
    assert.equal(r.data.customHome, true);
    assert.equal(r.data.totals.total, 13308);
  });

  test('a reader that closes the pipe early is not an error', async () => {
    const child = spawn(process.execPath, [MAIN, 'export'], { env: envFor(home), stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.stdout.destroy();
    assert.equal(await new Promise((resolve) => child.on('close', resolve)), 0);
    assert.equal(err.replace(SKIPPED, ''), '');
  });

  test('color follows the terminal, NO_COLOR, FORCE_COLOR, and --no-color', async () => {
    const colored = async (args, env, isTTY) => (await local(['tools', '--range', 'all', ...args], { env, isTTY, columns: isTTY ? 80 : undefined })).out.includes('\x1b[');
    assert.equal(await colored([], {}, true), true);
    assert.equal(await colored([], {}, false), false);
    assert.equal(await colored([], { FORCE_COLOR: '1' }, false), true);
    assert.equal(await colored([], { FORCE_COLOR: '0' }, true), false);
    assert.equal(await colored([], { NO_COLOR: '1' }, true), false);
    assert.equal(await colored(['--no-color'], { FORCE_COLOR: '1' }, true), false);
  });

  test('an engine failure exits 1 with one clear line', async () => {
    let err = '', out = '';
    const code = await run(['daily'], { env: {}, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } }, collect: async () => { throw new Error('The bundled ccusage engine is missing.'); } });
    assert.deepEqual([code, out, err], [1, '', 'Error: The bundled ccusage engine is missing.\n']);
  });
});
