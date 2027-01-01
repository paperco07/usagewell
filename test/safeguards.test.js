// Protections that would fail silently: offline mode, engine integrity, redaction, and damaged records.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { invocation, redactHome, unpackedPath, verifyBinary } from '../src/core/ccusage.js';
import { engineEnv } from '../src/core/env.js';
import { periodKeys } from '../src/desktop/renderer/model.js';
import { entryToRows, modelName, projectLabel } from '../src/core/providers/ccusage.js';
import { collectSnapshot } from '../src/core/snapshot.js';
import { filterRows, totals } from '../src/core/aggregate.js';
import { buildCsv, buildExport } from '../src/core/export.js';
import { formatField, formatTokens, formatTotalCost } from '../src/core/format.js';
import { checkName } from '../src/cli/output.js';

async function withFiles(files, check, prefix = 'usage-safe-') {
  const home = mkdtempSync(join(tmpdir(), prefix));
  try {
    for (const [rel, body] of Object.entries(files(home))) {
      mkdirSync(dirname(join(home, rel)), { recursive: true });
      writeFileSync(join(home, rel), body);
    }
    await check(home, () => collectSnapshot({ env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, USAGEWELL_DATA_HOME: home }, timezone: 'UTC' }));
  } finally { rmSync(home, { recursive: true, force: true }); }
}
let id = 0;
const claude = (day, model, input, output) => JSON.stringify({ type: 'assistant', timestamp: `2026-03-0${day}T10:00:00.000Z`, sessionId: 's', requestId: `r${++id}`, version: '2.0.0', message: { id: `m${id}`, role: 'assistant', ...(model ? { model } : {}), usage: { input_tokens: input, output_tokens: output } } });
const SONNET = 'claude-sonnet-4-20250514', OPUS = 'claude-opus-4-20250514';
const brief = (r) => [r.date, r.model, r.total, r.costStatus, r.cost === null ? null : Math.round(r.cost * 1e6)];

test('every engine run is offline, opted out of telemetry, and isolated from user settings', () => {
  const { argv, childEnv } = invocation(['daily'], { env: { LOG_LEVEL: '0', CCUSAGE_MODEL_ALIASES: 'a=b', DO_NOT_TRACK: '0', KEEP: '1' }, timezone: 'UTC', config: 'C:/x.json' });
  assert.deepEqual(argv, ['daily', '--json', '--offline', '--no-color', '--config', 'C:/x.json', '--timezone', 'UTC']);
  assert.deepEqual(childEnv, { KEEP: '1', DO_NOT_TRACK: '1', CCUSAGE_TELEMETRY_DISABLED: '1' });
});

test('a changed engine is refused, and the packaged path is outside the archive', () => withFiles(() => ({ 'engine.exe': 'abc' }), async (home) => {
  const file = join(home, 'engine.exe');
  await verifyBinary(file, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'); // published SHA-256 of "abc"
  writeFileSync(file, 'abd');
  await assert.rejects(verifyBinary(file, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'), { code: 'ENGINE_MODIFIED' });
  await assert.rejects(verifyBinary(join(home, 'removed.exe'), 'x'), { code: 'ENGINE_MISSING', message: 'The bundled ccusage engine is missing. Reinstall the app.' });
  assert.equal(unpackedPath('C:\\a\\app.asar\\node_modules\\x.exe'), 'C:\\a\\app.asar.unpacked\\node_modules\\x.exe');
  assert.equal(unpackedPath('/a/app.asar/x'), '/a/app.asar.unpacked/x');
}));

test('a custom data folder is never mixed with the real tool folders', () => {
  const { env, customHome } = engineEnv({ USAGEWELL_DATA_HOME: '/data', CLAUDE_CONFIG_DIR: '/real', CODEX_HOME: '/real', GEMINI_DATA_DIR: '/real', OPENCODE_DATA_DIR: '/real', XDG_DATA_HOME: '/real' });
  assert.equal(customHome, true);
  assert.ok(!JSON.stringify(env).includes('/real'));
});

test('tokens without a model are never credited to another model or called priced', () => withFiles(() => ({
  '.claude/projects/C--x/s.jsonl': [claude(1, SONNET, 1000, 100), claude(1, null, 1e6, 1e6), claude(2, null, 5e5, 0), claude(3, SONNET, 10, 0), claude(3, OPUS, 10, 0), claude(3, null, 7e5, 0)].join('\n'),
}), async (_home, collect) => {
  const snap = await collect();
  assert.deepEqual(snap.rows.map(brief).sort(), [
    ['2026-03-01', null, 2_000_000, 'unpriced', null], ['2026-03-01', SONNET, 1100, 'priced', 1000 * 3 + 100 * 15],
    ['2026-03-02', null, 500_000, 'unpriced', null],
    ['2026-03-03', null, 700_000, 'unpriced', null], ['2026-03-03', OPUS, 10, 'priced', 150], ['2026-03-03', SONNET, 10, 'priced', 30],
  ].sort());
  assert.equal(totals(snap.rows).unpricedTokens, 3_200_000);
  assert.match(formatTotalCost(totals(snap.rows)), /^≥ /);
}));

test('reasoning counts as included only when every model that day is priced', () => {
  const none = { outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }, m = (modelName, extra) => ({ modelName, ...none, inputTokens: 1, cost: 1, ...extra });
  const convert = (...models) => entryToRows({ ...none, inputTokens: models.length, totalTokens: models.length + 5, modelBreakdowns: models }, '2026-01-01', 'gemini').at(-1);
  assert.equal(convert(m('a'), m('b')).costStatus, 'included');
  assert.equal(convert(m('a'), m('b', { cost: 0, missingPricing: true })).costStatus, 'unpriced');
  assert.deepEqual([convert(m('a')).model, convert(m('a')).other], ['a', 5]);
  assert.equal(convert(m('a', { estimatedPricing: true })).costStatus, 'estimated');
});

test('impossible counts lose one tool and day, not everything', () => withFiles(() => ({
  '.claude/projects/C--x/s.jsonl': [claude(1, SONNET, 100, 0), claude(2, SONNET, 1e17, 0)].join('\n'),
}), async (_home, collect) => {
  const snap = await collect();
  assert.deepEqual(snap.rows.map((r) => [r.date, r.total]), [['2026-03-01', 100]]);
  assert.equal(totals(snap.projectRows).total, 100);
  assert.ok(snap.warnings.some((w) => /Claude Code: usage on 2026-03-02 was left out/.test(w)), snap.warnings.join());
}));

test('impossible dates are left out with a warning', () => withFiles(() => ({
  '.claude/projects/C--x/s.jsonl': [claude(1, SONNET, 100, 0), ...['9999-12-31', '0001-01-01', '1970-01-01', '2999-01-01'].map((d, i) => claude(2 + i, SONNET, 7, 0).replace(/2026-03-\d\d/, d))].join('\n'),
}), async (_home, collect) => {
  const snap = await collect();
  assert.deepEqual(snap.rows.map((r) => [r.date, r.total]), [['2026-03-01', 100]]);
  assert.equal(totals(snap.projectRows).total, 100);
  assert.deepEqual(snap.warnings, ['Claude Code: usage with an impossible date was left out']);
  assert.equal(snap.sources.find((s) => s.id === 'claude').status, 'active');
  assert.ok(periodKeys('9999-12-30', '9999-12-31', 'daily').length <= 50_000, 'the period list always ends');
}));

test('a tool with only damaged records is not reported as having none', () => withFiles(() => ({ '.claude/projects/C--x/s.jsonl': claude(1, SONNET, 1e17, 0) }), async (_home, collect) => {
  const snap = await collect();
  assert.equal(snap.rows.length, 0);
  assert.deepEqual(snap.sources.filter((s) => s.status === 'error').map((s) => s.id), ['claude']);
}));

test('records the engine skips are reported as damaged', () => withFiles(() => ({ '.claude/projects/C--x/s.jsonl': claude(1, SONNET, -5, 0) }), async (_home, collect) => {
  const snap = await collect();
  assert.deepEqual([snap.rows.length, snap.sources.filter((s) => s.status === 'error').map((s) => s.id)], [0, ['claude']], snap.warnings.join());
}));

const codexUsage = (input, cached, write, output) => ({ input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: write, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output });
const codexLog = (model, usage) => [
  { timestamp: '2026-03-01T10:00:00.000Z', type: 'session_meta', payload: { id: '22222222-2222-4222-8222-222222222222', timestamp: '2026-03-01T10:00:00.000Z', cwd: '/w' } },
  ...(model ? [{ timestamp: '2026-03-01T10:00:01.000Z', type: 'turn_context', payload: { model } }] : []),
  { timestamp: '2026-03-01T10:00:02.000Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage, last_token_usage: usage } } },
].map((x) => JSON.stringify(x)).join('\n');
const codexFile = '.codex/sessions/2026/03/01/rollout-2026-03-01T10-00-00-22222222-2222-4222-8222-222222222222.jsonl';

test('a guessed Codex model is not named, and its cost is an estimate', () => Promise.all([[null, 'estimated'], ['gpt-5', 'priced']].map(([model, status]) =>
  withFiles(() => ({ [codexFile]: codexLog(model, codexUsage(100, 0, 0, 10)) }), async (_home, collect) => {
    assert.deepEqual((await collect()).rows.map((r) => [r.model, r.total, r.costStatus]), [[model, 110, status]]);
  }))));

test('Codex cache writes keep the total intact', () => withFiles(() => ({ [codexFile]: codexLog('gpt-5', codexUsage(1000, 400, 100, 50)) }), async (_home, collect) => {
  const [r] = (await collect()).rows;
  assert.equal(r.total, 1050);
  assert.deepEqual([r.input, r.cacheRead, r.cacheWrite, r.output], [500, 400, 100, 50]);
}));

test('usernames and local paths are removed from project and model names', () => withFiles((home) => ({
  [`.claude/projects/${home.replace(/[^a-zA-Z0-9]/g, '-')}-secret-app/s.jsonl`]: claude(1, 'C:\\Users\\RealName\\models\\llama.gguf', 100, 0),
  '.claude/projects/C--Users-RealName-acme/s.jsonl': claude(1, SONNET, 100, 0),
}), async (home, collect) => {
  const snap = await collect();
  assert.deepEqual([...new Set(snap.projectRows.map((r) => r.project))].sort(), ['acme', 'secret-app']);
  assert.ok(!`${buildCsv(snap)}${JSON.stringify(buildExport(snap, { includeProjects: true }))}`.includes('RealName'));
  for (const [given, shown] of [['D--Users-Jo-x', 'x'], ['-home-jo-x', 'x'], ['-mnt-c-Users-Jo-x', 'x'], ['-Users-jo-x', 'x'], ['C--Users-Jo', '~'], ['C--work-x', 'C--work-x'],
    ['--wsl-localhost-Ubuntu-home-Jo-x', 'x'], ['--wsl--Ubuntu-22-04-home-Jo-x', 'x'], ['--server-Users-Jo-x', 'x'], ['--nas-homes-Jo-x', 'x'], ['--server-share-home-automation-app', '--server-share-home-automation-app'], ['-var-home-Jo-x', 'x'], ['-export-home-Jo-x', 'x'], ['-c-Users-Jo-x', 'x'], ['C--Documents-and-Settings-Jo-x', 'x'], ['C--work-home-page-x', 'C--work-home-page-x']]) assert.equal(projectLabel(given, home), shown);
  for (const [given, shown] of [['openrouter/openai/gpt-5', 'openrouter/openai/gpt-5'], ['/home/jo/m.gguf', 'Unknown model'], ['~/m.gguf', 'Unknown model'], ['[pi] /home/Jo Doe/m.gguf', 'Unknown model'], ['[pi] C:\\Users\\Jo\\m.gguf', 'Unknown model'], ['ollama:~/m.gguf', 'Unknown model'], ['[pi] openai/gpt-5', '[pi] openai/gpt-5'], ['llama3:8b', 'llama3:8b'], ['llamacpp//home/Jo/m.gguf', 'Unknown model'], ['lmstudio/Users/Jo/m.gguf', 'Unknown model'], ['http://localhost:1234/v1/foo', 'Unknown model'], ['https://u:p@host/models/qwen3?key=SECRET#x', 'qwen3'], ['http://localhost:1234', 'Unknown model'], ['[pi] http://localhost:8080/models/qwen3', '[pi] qwen3'], ['vllm/root/bob/x.gguf', 'Unknown model'], ['home/bob/m.gguf', 'Unknown model'], ['ollama/C:/Users/Jo/m.gguf', 'Unknown model'], ['arn:aws:bedrock:us-east-1:123456789012:foo', 'Unknown model'], ['', null]]) assert.equal(modelName(given), shown);
}));

test('the home folder is redacted in any case and slash style', () => {
  for (const s of ['c:\\users\\JO\\x', 'C:\\\\Users\\\\Jo\\\\x', 'C:/Users/Jo/x']) assert.match(redactHome(s, 'C:\\Users\\Jo'), /^~[\\/]+x$/);
  assert.equal(redactHome('C:\\Users\\Joan\\x', 'C:\\Users\\Jo'), 'C:\\Users\\Joan\\x');
  assert.equal(redactHome('/home/jo/x', '/home/jo'), '~/x');
});

test('token types a tool never records are unavailable, not zero', () => withFiles(() => ({
  '.gemini/tmp/x/chats/session-1.json': JSON.stringify({ sessionId: 'g', projectHash: 'x', messages: [{ id: 'g1', type: 'gemini', timestamp: '2026-03-01T10:00:00.000Z', model: 'gemini-2.5-pro', content: '', tokens: { input: 10, output: 1, cached: 0, thoughts: 0, tool: 0, total: 11 } }] }),
  '.claude/projects/C--x/s.jsonl': claude(1, SONNET, 100, 0),
}), async (_home, collect) => {
  const snap = await collect(), gemini = totals(filterRows(snap.rows, { sources: ['gemini'] }));
  assert.equal(formatField(gemini, 'cacheWrite'), 'Unavailable');
  assert.equal(formatField(gemini, 'cacheRead'), '0');
  assert.equal(formatField(totals(snap.rows), 'cacheWrite'), '0');
  assert.equal(buildExport(snap).tools.find((t) => t.name === 'Gemini CLI').cacheWrite, null);
  assert.match(buildCsv(snap), /Gemini CLI,Google,gemini-2.5-pro,10,1,0,,0,11,/);
}));

test('an unrecognized tool is skipped with a warning', async () => {
  const row = { date: '2026-01-01', source: 'new-tool', model: 'm', input: 1, output: 0, cacheRead: 0, cacheWrite: 0, other: 0, total: 1, cost: null, costStatus: 'unpriced' };
  const s = await collectSnapshot({ providers: [{ id: 'p', name: 'p', version: '1', sources: ['x'], collect: async () => ({ rows: [row], projectRows: [], projectSources: [], warnings: [] }) }] });
  assert.equal(s.rows.length, 0);
  assert.match(s.warnings[0], /unrecognized tool/);
});

test('reading a write-ahead-log database leaves its content unchanged', () => withFiles(() => ({ '.local/share/opencode/x': '' }), async (home, collect) => {
  const file = join(home, '.local/share/opencode/opencode.db'), t = Date.parse('2026-03-01T10:00:00Z');
  const db = new DatabaseSync(file);
  db.exec('pragma journal_mode=wal; create table session(id text primary key, project_id text, parent_id text, directory text, title text, version text, time_created int, time_updated int); create table message(id text primary key, session_id text, time_created int, time_updated int, data text)');
  db.prepare("insert into session values('s','p',null,'/w','t','1',?,?)").run(t, t);
  db.prepare("insert into message values('m','s',?,?,?)").run(t, t, JSON.stringify({ id: 'm', role: 'assistant', modelID: 'gpt-5', providerID: 'openai', cost: 0, tokens: { input: 7, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: t, completed: t } }));
  db.close();
  const before = readFileSync(file);
  assert.equal(totals((await collect()).rows).total, 7);
  assert.deepEqual(readFileSync(file), before);
}));

test('number formatting never prints 1000K or a zero lower bound', () => {
  assert.deepEqual([999_499, 999_500, 999_949, 999_500_000].map((n) => formatTokens(n)), ['999K', '1.0M', '1.0M', '1.0B']);
  const r = { date: '2026-01-01', source: 'claude', model: 'm', input: 1, output: 0, cacheRead: 0, cacheWrite: 0, other: 0, total: 1 };
  assert.equal(formatTotalCost(totals([{ ...r, cost: 0, costStatus: 'priced' }, { ...r, cost: null, costStatus: 'unpriced' }])), 'Unavailable');
});

test('output names that Windows treats specially are refused', () => {
  for (const p of ['NUL', 'x/con.svg', 'x.svg:ads', 'a?b.svg', 'out/', 'a.svg.']) assert.throws(() => checkName(p, 'win32'), undefined, p);
  for (const p of ['C:\\x\\card.svg', '..\\card.svg', 'my card.svg']) checkName(p, 'win32');
});
