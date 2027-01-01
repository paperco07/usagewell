// Expected values below were calculated by hand from the records in fixtures/build-home.js and
// the records written here. They are not copied from ccusage output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildHome } from './fixtures/build-home.js';
import { collectSnapshot } from '../src/core/snapshot.js';
import { history } from '../src/core/aggregate.js';

async function withHome(build, timezone, check) {
  const home = mkdtempSync(join(tmpdir(), 'usage-manual-'));
  try {
    build(home);
    const env = { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, USERPROFILE: home, HOME: home, APPDATA: join(home, 'AppData/Roaming'), LOCALAPPDATA: join(home, 'AppData/Local') };
    await check(await collectSnapshot({ env, timezone }));
  } finally { rmSync(home, { recursive: true, force: true }); }
}
// Costs are compared in millionths of a dollar: tokens x published USD price per million tokens.
const compact = (r) => [r.date, r.source, r.model, r.input, r.output, r.cacheRead, r.cacheWrite, r.other, r.total, r.cost === null ? null : Math.round(r.cost * 1e6)];
const sorted = (rows) => rows.map(compact).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

test('every fixture row matches hand-calculated tokens and prices', () => withHome(buildHome, 'UTC', (snap) => {
  const expected = [
    // a1 once although present three times: 1000x3 + 200x15 + 4000x0.30 + 300x3.75 = 3000+3000+1200+1125
    ['2026-01-05', 'claude', 'claude-sonnet-4-20250514', 1000, 200, 4000, 300, 0, 5500, 8325],
    // a2: 500x15 + 100x75
    ['2026-01-06', 'claude', 'claude-opus-4-20250514', 500, 100, 0, 0, 0, 600, 15000],
    // older record: 10x3 + 5x15; its stored $99 is ignored
    ['2026-01-06', 'claude', 'claude-sonnet-4-20250514', 10, 5, 0, 0, 0, 15, 105],
    // two turns; input includes cached: (3000-1400)x1.25 + 500x10 + 1400x0.125 = 2000+5000+175
    ['2026-01-06', 'codex', 'gpt-5', 1600, 500, 1400, 0, 0, 3500, 7175],
    // g1: (1000-600)x1.25 + (100+40 thinking)x10 + 600x0.125 = 500+1400+75
    ['2026-01-07', 'gemini', 'gemini-2.5-pro', 400, 100, 600, 0, 0, 1100, 1975],
    // g2: 200x0.30 + (20+8 thinking)x2.50 = 60+70
    ['2026-01-07', 'gemini', 'gemini-2.5-flash', 200, 20, 0, 0, 0, 220, 130],
    // thinking tokens, 40+8, priced above but not assigned to a model by the engine
    ['2026-01-07', 'gemini', null, 0, 0, 0, 0, 48, 48, null],
    // msg_1: 100x3 + 50x15 + 1000x0.30 + 20x3.75 = 300+750+300+75
    ['2026-01-08', 'opencode', 'claude-sonnet-4-20250514', 100, 50, 1000, 20, 0, 1170, 1425],
    // msg_2: 300x1.25 + (60+25 reasoning)x10 = 375+850
    ['2026-01-08', 'opencode', 'gpt-5', 300, 60, 0, 0, 0, 360, 1225],
    ['2026-01-08', 'opencode', null, 0, 0, 0, 0, 25, 25, null],
    // b1: no published price
    ['2026-02-02', 'claude', 'mystery-model-9000', 700, 70, 0, 0, 0, 770, null],
  ];
  assert.deepEqual(sorted(snap.rows), expected.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)));
  assert.deepEqual(history(snap.rows, 'weekly').map((h) => [h.key, h.total]), [['2026-01-05', 5500 + 615 + 3500 + 1368 + 1555], ['2026-02-02', 770]]);
  assert.deepEqual(history(snap.rows, 'monthly').map((h) => [h.key, h.total]), [['2026-01', 12538], ['2026-02', 770]]);
}));

const line = (id, ts, usage, extra) => JSON.stringify({ type: 'assistant', timestamp: ts, sessionId: 's', requestId: `r_${id}`, version: '2.0.0', message: { id: `m_${id}`, role: 'assistant', model: 'claude-sonnet-4-20250514', usage, content: [] }, ...extra });
const writeClaude = (lines) => (home) => {
  mkdirSync(join(home, '.claude/projects/C--work-x'), { recursive: true });
  writeFileSync(join(home, '.claude/projects/C--work-x/s.jsonl'), lines.join('\n') + '\n');
};

test('a streamed message written several times counts its final usage once', () => withHome(writeClaude([
  line('s', '2026-03-01T10:00:00.000Z', { input_tokens: 10, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }),
  line('s', '2026-03-01T10:00:01.000Z', { input_tokens: 10, output_tokens: 90, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }),
  line('s', '2026-03-01T10:00:02.000Z', { input_tokens: 10, output_tokens: 250, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }),
]), 'UTC', (snap) => assert.deepEqual(snap.rows.map(compact), [['2026-03-01', 'claude', 'claude-sonnet-4-20250514', 10, 250, 0, 0, 0, 260, 10 * 3 + 250 * 15]])));

test('one-hour cache writes use their own published price', () => withHome(writeClaude([
  line('c', '2026-03-01T10:00:00.000Z', { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1500, cache_read_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 500, ephemeral_1h_input_tokens: 1000 } }),
]), 'UTC', (snap) => assert.equal(Math.round(snap.rows[0].cost * 1e6), 500 * 3.75 + 1000 * 6)));

test('usage is dated in the chosen time zone, across month and daylight-saving boundaries', async () => {
  const u = (n) => ({ input_tokens: n, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  // New York changes clocks at 07:00 UTC on 2026-03-08, so midnight is 05:00 UTC before and 04:00 UTC after.
  const build = writeClaude([line('1', '2026-01-31T23:30:00.000Z', u(1)), line('2', '2026-03-08T04:59:00.000Z', u(10)), line('3', '2026-03-09T03:59:00.000Z', u(100)), line('4', '2026-03-09T04:00:00.000Z', u(1000))]);
  const days = (snap) => history(snap.rows, 'daily').map((h) => [h.key, h.total]);
  await Promise.all([
    withHome(build, 'Asia/Tokyo', (s) => assert.deepEqual(days(s), [['2026-02-01', 1], ['2026-03-08', 10], ['2026-03-09', 1100]])),
    withHome(build, 'America/New_York', (s) => assert.deepEqual(days(s), [['2026-01-31', 1], ['2026-03-07', 10], ['2026-03-08', 100], ['2026-03-09', 1000]])),
  ]);
});

test('OpenCode SQLite storage is read for both schemas and channel-named files', async () => {
  const t = Date.parse('2026-04-01T12:00:00Z');
  const message = { id: 'm1', role: 'assistant', modelID: 'gpt-5', providerID: 'openai', model: { id: 'gpt-5', providerID: 'openai' }, cost: 0, tokens: { input: 100, output: 20, reasoning: 0, cache: { read: 3, write: 0 } }, time: { created: t, completed: t + 1 } };
  const build = (file, v2) => (home) => {
    const dir = join(home, '.local/share/opencode');
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, file));
    db.exec('create table session(id text primary key, project_id text, parent_id text, directory text, title text, version text, time_created int, time_updated int)');
    db.prepare("insert into session values('s1','p',null,'/w','t','1',?,?)").run(t, t);
    db.exec(v2 ? 'create table session_message(id text primary key, session_id text, type text, seq int, time_created int, time_updated int, data text)'
      : 'create table message(id text primary key, session_id text, time_created int, time_updated int, data text)');
    if (v2) db.prepare("insert into session_message values('m1','s1','assistant',1,?,?,?)").run(t, t, JSON.stringify(message));
    else db.prepare("insert into message values('m1','s1',?,?,?)").run(t, t, JSON.stringify(message));
    db.close();
  };
  const expected = [['2026-04-01', 'opencode', 'gpt-5', 100, 20, 3, 0, 0, 123, Math.round(100 * 1.25 + 20 * 10 + 3 * 0.125)]];
  await Promise.all([['opencode.db', false], ['opencode.db', true], ['opencode-stable.db', false], ['opencode-stable.db', true]].map(([f, v2]) =>
    withHome(build(f, v2), 'UTC', (s) => assert.deepEqual(s.rows.map(compact), expected, `${f} v2=${v2}`))));
});
