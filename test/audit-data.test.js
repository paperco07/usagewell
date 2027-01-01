// Regression tests: private model names, missing costs, and guessed Codex models.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { buildCardData, normalizeOptions, renderCard } from '../src/cards/index.js';
import { run } from '../src/cli/run.js';
import { totals } from '../src/core/aggregate.js';
import * as catalog from '../src/core/catalog.js';
import { runCcusage } from '../src/core/ccusage.js';
import { engineEnv } from '../src/core/env.js';
import { buildCsv, buildExport } from '../src/core/export.js';
import { ccusageProvider, entryToRows, modelName, projectLabel } from '../src/core/providers/ccusage.js';
import { collectSnapshot, validateRow } from '../src/core/snapshot.js';

const { vendorOf, publicModel = modelName } = catalog; // Older versions have no publicModel.
const NOW = new Date('2026-03-20T12:00:00Z');
async function snapshotOf(files, options) {
  const home = mkdtempSync(join(tmpdir(), 'usage-audit-'));
  try {
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(dirname(join(home, rel)), { recursive: true });
      writeFileSync(join(home, rel), body);
    }
    return await collectSnapshot({ env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, USAGEWELL_DATA_HOME: home }, timezone: 'UTC', now: NOW, ...options });
  } finally { rmSync(home, { recursive: true, force: true }); }
}
/** A snapshot from engine output that the pinned engine does not produce itself. */
const snapshotFrom = (convert, source = 'claude') => collectSnapshot({ timezone: 'UTC', now: NOW, env: { USAGEWELL_DATA_HOME: join(tmpdir(), 'usage-audit-none') }, providers: [{ ...ccusageProvider, sources: [source], collect: async () => ({ rows: convert(), projectRows: [], projectSources: [], warnings: [] }) }] });

/** Everything that leaves the app: both exports, a card with every breakdown, and the CLI's text, JSON, and warnings. */
async function outputs(snap, extra = []) {
  const cli = async (...argv) => {
    let text = '';
    const sink = () => new Writable({ write(chunk, _e, done) { text += chunk; done(); } });
    await run([...argv, ...extra], { env: { COLUMNS: '160' }, stdout: sink(), stderr: sink(), collect: async () => snap });
    return text;
  };
  const options = normalizeOptions({ stats: ['topModel', 'models', 'cost'], range: 'all' }), data = buildCardData(snap, options);
  return { json: JSON.stringify(buildExport(snap)), csv: buildCsv(snap), card: JSON.stringify(data) + renderCard(data, options),
    models: await cli('models', '--range', 'all'), modelsJson: await cli('models', '--range', 'all', '--json'), summary: await cli('--range', 'all'), exported: await cli('export', '--format', 'json') };
}
const claudeLog = (models) => models.map((model, i) => JSON.stringify({ type: 'assistant', timestamp: '2026-03-01T10:00:00.000Z', sessionId: 's', requestId: `r${i}`, version: '2.0.0', message: { id: `m${i}`, role: 'assistant', model, usage: { input_tokens: 2 ** i, output_tokens: 0 } } })).join('\n');

let session = 0, tick = 0;
/** One Codex session. Items are [model] for a recorded model or [input, output] for usage. */
const codex = (day, ...items) => {
  const id = `00000000-0000-4000-8000-${String(++session).padStart(12, '0')}`, at = () => new Date(Date.parse(`${day}T10:00:00Z`) + ++tick * 1000).toISOString();
  const all = [0, 0], usage = ([i, o]) => ({ input_tokens: i, cached_input_tokens: 0, output_tokens: o, reasoning_output_tokens: 0, total_tokens: i + o });
  return { [`.codex/sessions/${day.replaceAll('-', '/')}/rollout-${day}T10-00-00-${id}.jsonl`]: [{ timestamp: at(), type: 'session_meta', payload: { id, timestamp: at(), cwd: '/w' } }, ...items.map((x) => {
    if (x.length === 1) return { timestamp: at(), type: 'turn_context', payload: { model: x[0] } };
    all[0] += x[0]; all[1] += x[1];
    return { timestamp: at(), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage(all), last_token_usage: usage(x) } } };
  })].map((x) => JSON.stringify(x)).join('\n') };
};
const brief = (snap) => snap.rows.map((r) => [r.date, r.model, r.vendor, r.total, r.costStatus]).sort();

test('privacy: a path in a model name leaves through no export, card, or command', async () => {
  const names = ['local/Profiles/Avery/models/m', 'D:\\Backup\\Avery\\m1.gguf', '\\\\nas\\Avery\\m2.gguf', 'models/Avery/m3', 'http://avery@host.example/Avery/m4', 'accounts/Avery/models/m5', 'ft:gpt-4o:avery-org:avery:id1', 'data/Avery', '/srv/llm/avery', 'D:/llms/Avery', '/srv/avery/qwen3-8b.gguf'];
  const snap = await snapshotOf({ '.claude/projects/C--x/s.jsonl': claudeLog(names) });
  assert.equal(totals(snap.rows).total, 2 ** names.length - 1, 'no tokens are lost');
  for (const [where, text] of Object.entries({ snapshot: JSON.stringify(snap), ...await outputs(snap), ...await outputs(snap, ['--model', 'E:\\Avery\\other.gguf']) })) assert.doesNotMatch(text, /avery|profiles|backup|nas\b/i, where);
  assert.deepEqual(snap.rows.map((r) => r.model).sort(), [...Array(9).fill('Unknown model'), 'ft:gpt-4o', 'qwen3-8b.gguf'].sort());
});

test('privacy: filters repeated in an export are cleaned, and projects are named only on request', () => {
  const snap = { rows: [], projectRows: [], sources: [] }, filter = { models: ['/home/avery/m.gguf'], projects: ['client-avery'] };
  assert.doesNotMatch(JSON.stringify(buildExport(snap, { filter })), /avery/);
  assert.deepEqual(buildExport(snap, { filter, includeProjects: true }).filter.projects, ['client-avery']);
});

test('privacy: ordinary model names do not change', () => {
  for (const name of ['claude-sonnet-4-20250514', 'us.anthropic.claude-sonnet-4-20250514-v1:0', 'claude-sonnet-4@20250514', 'claude-opus-4-5@eu', 'claude-opus-4-6[1m]', 'llama3:8b', 'qwen2.5-coder:14b', 'deepseek-r1:0528', 'gpt-4.1-mini', 'o3',
    'openrouter/openai/gpt-5', 'openrouter/auto', 'qwen/qwen3-coder:free', 'Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8', 'bedrock/us-east-1/anthropic.claude-v2:1', 'vertex_ai/claude-sonnet-4@20250514', 'hf:zai-org/GLM-4.6', '@cf/meta/llama-3.1-8b-instruct',
    'Gemini 3 Pro (High)', '[pi] gpt-5', '[pi] openai/gpt-5', '[openclaw] claude-opus-4-6', '~anthropic/claude-opus-latest', 'model_placeholder_m533', 'm.Q4_K_M.gguf']) assert.equal(modelName(name), name);
  assert.equal(modelName('fireworks_ai/accounts/fireworks/models/kimi-k2'), 'fireworks_ai/kimi-k2');
});

test('privacy: what cannot be a public model name gets a safe label', () => {
  for (const [name, shown] of [['C:\\Users\\Avery', 'Unknown model'], ['/home/avery/', 'Unknown model'], ['accounts/avery', 'Unknown model'], ['avery@example.com', 'Unknown model'], ['avery@laptop', 'Unknown model'], ['~avery', 'Unknown model'],
    ['C--Users-Avery-models-m', 'Unknown model'], ['-home-avery-m', 'Unknown model'], ['localhost:8080', 'Unknown model'], ['avery.example.com:8080', 'Unknown model'], ['tunedModels/avery-abc', 'Unknown model'], ['https://avery.example.com', 'Unknown model'],
    ['arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/avery1', 'Unknown model'], ['arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-v1:0', 'us.anthropic.claude-sonnet-4-v1:0'],
    ['bedrock/arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-v1:0', 'bedrock/us.anthropic.claude-sonnet-4-v1:0'],
    ['openai/ft:gpt-4o-mini-2024-07-18:avery-org::id', 'openai/ft:gpt-4o-mini-2024-07-18'], ['ft:avery-base:org:name:id', 'Fine-tuned model'], ['gpt-4o-2024-08-06.ft-0123-avery', 'ft:gpt-4o-2024-08-06'],
    ['models--Avery--llama-3', 'llama-3'], ['models--Avery--m', 'Unknown model'], ['C:m.gguf', 'Unknown model'], ['/openai/avery/gpt-5', 'gpt-5'], ['openai/avery/gpt-5', 'openai/gpt-5'], ['openai/avery/m', 'Unknown model'], ['%2Fhome%2Favery%2Fllama3', 'llama3'], ['%252Fhome%252Favery%252Fllama3', 'llama3'],
    ['$HOME/avery/o3', 'o3'], ['..\\..\\avery\\glm-4.6', 'glm-4.6'], ['\\\\wsl$\\Ubuntu\\home\\avery\\yi-34b', 'yi-34b'], ['x/saphira', 'Unknown model'], ['x/Claudette', 'Unknown model'], ['x/Yi Zhang', 'Unknown model'], ['x/nova', 'Unknown model'], ['x/command-r-plus', 'command-r-plus'], ['x/Nous-Hermes-2', 'Nous-Hermes-2'],
    ['[pi] /home/avery/phi-4', '[pi] phi-4'], ['[Avery] m/x', 'Unknown model'], ['名前', 'Unknown model'], [' ', null]]) assert.equal(modelName(name), shown, name);
});

test('privacy: no generated path keeps its private parts, and cleaning is stable', () => {
  let seed = 7;
  const pick = (list) => list[((seed = (seed * 1103515245 + 12345) % 2147483648) >>> 8) % list.length];
  const roots = ['', '/', './', '../', '~/', 'C:\\', 'd:/', '\\\\srv-SECRET\\', '\\\\?\\C:\\', '//wsl.localhost/Ubuntu/', 'file:///', 'http://h-SECRET:80/', 'https://SECRET:pw@h/v1/', 'local/', 'ollama/', 'openai/', 'openrouter/openai/', '[pi] ', '[pi] /', 'bedrock/arn:aws:bedrock:us-east-1:SECRET:x/', 'accounts/', 'vertex_ai/projects/', 'see "C:\\'];
  const folders = ['SECRET', 'Users', 'home', 'Profiles', 'SECRET Doe', 'SECRET.corp', 'my-SECRET', 'models', 'é-SECRET', 'secret@SECRET.com', 'AppData', '.cache', 'SECRET$', 'x%20SECRET'];
  const slashes = ['/', '\\', '//', '\\\\', '%2F', '%5c', '%252f', '\u2215', '\u2044', '\uff0f', '\uff3c', '\u29f8', ' / '];
  const files = ['llama-3.gguf', 'qwen3:8b', 'claude-sonnet-4-20250514', 'Mixtral 8x7B'];
  const seen = new Set();
  for (let i = 0; i < 20_000; i++) {
    const slash = pick(slashes), depth = 1 + (i % 5);
    const name = pick(roots) + Array.from({ length: depth }, () => pick(folders)).join(slash) + slash + pick([...files, ...folders]), shown = modelName(name);
    assert.doesNotMatch(shown, /secret|users|home|profiles|appdata|cache/i, name);
    assert.equal(modelName(shown), shown, name);
    seen.add(shown);
  }
  assert.ok(files.every((f) => seen.has(f)), 'the useful part is kept');
});

test('privacy: cleaning any text twice gives the same name, so no odd name can make a provider fail', () => {
  let seed = 11;
  const next = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648) >>> 8) % n;
  const parts = ['ft:', ':ft-', '.ft-', 'arn:', '://', '/', '\\', 'C:', 'file:', '~', '@', '"', "'", '(', ')', '[pi] ', '[', ']', '%2f', '%25', '%', '?', '#', '--', 'models--', ':', '.', '..', ' ', ';', '\u202e', '\n', 'é', '８', '\ud800', 'gpt-4o', 'claude', 'openai', 'us', 'm', 'home', 'localhost', '8080', '20250514', 'unknown', '1', 'a'];
  for (let i = 0; i < 100_000; i++) {
    const name = Array.from({ length: 1 + next(8) }, () => parts[next(parts.length)]).join(''), shown = modelName(name);
    if (shown !== null) assert.equal(publicModel(shown), shown, JSON.stringify(name));
  }
});

test('privacy: no provider can pass a private model or project name', () => {
  const row = { date: '2026-01-01', source: 'x', model: 'm', input: 1, output: 0, cacheRead: 0, cacheWrite: 0, other: 0, total: 1, cost: null, costStatus: 'unpriced' }, allowed = new Set(['x']);
  validateRow(row, allowed);
  for (const model of ['local/Profiles/Avery/models/m', '/home/avery/m', 'a@b.com', '']) assert.throws(() => validateRow({ ...row, model }, allowed), (e) => !/avery/i.test(e.message), model);
  assert.throws(() => validateRow({ ...row, project: '/home/avery' }, allowed, { project: true }));
});

test('privacy: more user folders are removed from project names', () => {
  for (const [name, shown] of [['D--Profiles-Avery-app', 'app'], ['C--Windows-old-Users-Avery-app', 'app'], ['-Volumes-Backup-Users-avery-app', 'app'], ['-media-avery-app', 'app'], ['-run-media-avery-app', 'app'], ['/home/avery/app', 'app'],
    ['C--work-profiles-app', 'C--work-profiles-app'], ['C--work-media-app', 'C--work-media-app'], ['-work-media-app', '-work-media-app'], ['C--work-users-api', 'C--work-users-api']]) assert.equal(projectLabel(name, 'C:\\Users\\Someone'), shown);
});

const five = { inputTokens: 5, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 };
const entry = (model, extra) => ({ ...five, totalTokens: 5, modelBreakdowns: [{ modelName: 'claude-x', ...five, ...model }], ...extra });

test('cost: a missing cost is unavailable, not a price of 0', async () => {
  for (const cost of [undefined, null]) {
    const snap = await snapshotFrom(() => entryToRows(entry({ cost }), '2026-03-01', 'claude'));
    assert.deepEqual(snap.rows.map((r) => [r.total, r.cost, r.costStatus]), [[5, null, 'unpriced']]);
    assert.match(buildCsv(snap), /,5,,unpriced\r\n$/);
    const { totals: t, models } = buildExport(snap);
    assert.deepEqual([t.costUSD, t.unpricedTokens, models[0].costUSD], [null, 5, null]);
    const out = await outputs(snap);
    assert.match(out.models, /claude-x .*Unavailable/);
    for (const text of Object.values(out)) assert.doesNotMatch(text, /\$0/);
  }
});

test('cost: a real price of 0 stays 0', async () => {
  const snap = await snapshotFrom(() => entryToRows(entry({ cost: 0 }), '2026-03-01', 'claude'));
  assert.deepEqual(snap.rows.map((r) => [r.cost, r.costStatus]), [[0, 'priced']]);
  assert.match(buildCsv(snap), /,5,0,priced\r\n$/);
  assert.equal(buildExport(snap).totals.costUSD, 0);
  assert.match((await outputs(snap)).models, /claude-x .*\$0\.00/);
});

test('cost: a row without a cost cannot claim to be priced', () => {
  const [row] = entryToRows(entry({ cost: 1 }), '2026-03-01', 'claude');
  for (const costStatus of ['priced', 'estimated']) assert.throws(() => validateRow({ ...row, cost: null, costStatus }, new Set(['claude'])), /without a cost/);
});

test('tokens: an absent count is accepted only when the totals prove it is 0', () => {
  const convert = (model, extra) => entryToRows(entry({ cost: 1, ...model }, extra), '2026-03-01', 'claude');
  assert.equal(convert({ cacheReadTokens: undefined }, { cacheReadTokens: undefined })[0].total, 5);
  assert.throws(() => convert({}, { totalTokens: undefined }), TypeError);
  assert.throws(() => convert({}, { totalTokens: 9, cacheReadTokens: undefined }), /Missing cacheReadTokens/);
  assert.throws(() => convert({ cacheReadTokens: undefined }, { totalTokens: 9, cacheReadTokens: 4 }), /Missing cacheReadTokens/);
  assert.throws(() => convert({ inputTokens: undefined }), /Missing inputTokens/);
});

test('guessed Codex models appear in no view, export, or card, and keep their estimated cost', async () => {
  const snap = await snapshotOf({ ...codex('2026-03-01', [1_000_000, 100_000]), ...codex('2026-03-02', ['codex-auto-review'], [2_000_000, 0]), ...codex('2026-03-03', ['gpt-5-codex'], [500, 50]) });
  assert.deepEqual(brief(snap), [['2026-03-01', null, 'Unknown', 1_100_000, 'estimated'], ['2026-03-02', null, 'Unknown', 2_000_000, 'estimated'], ['2026-03-03', 'gpt-5-codex', 'OpenAI', 550, 'priced']]);
  assert.ok(snap.rows.every((r) => r.cost > 0));
  const out = await outputs(snap);
  for (const [where, text] of Object.entries(out)) assert.doesNotMatch(text, /gpt-5(?!-codex)|gpt-5\.\d|auto-review/, where);
  assert.match(out.models, /Not attributed to a model .*\$/);
  assert.match(out.csv, /2026-03-01,Codex,Unknown,,1000000,100000,0,0,0,1100000,[\d.]+,estimated/);
});

test('recorded and guessed use of one Codex model on the same day are separated', async () => {
  const files = { ...codex('2026-03-02', ['gpt-5'], [200, 20]), ...codex('2026-03-02', [300, 30]), ...codex('2026-03-02', ['gpt-5'], [7, 0], ['gpt-5-codex'], [9, 0]) };
  const snap = await snapshotOf(files);
  assert.deepEqual(brief(snap), [['2026-03-02', 'gpt-5', 'OpenAI', 227, 'priced'], ['2026-03-02', 'gpt-5-codex', 'OpenAI', 9, 'priced'], ['2026-03-02', null, 'Unknown', 330, 'estimated']].sort());
  const cost = (i, o) => (i * 1.25 + o * 10) / 1e6, near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} ${b}`);
  near(snap.rows.find((r) => r.model === 'gpt-5').cost, cost(207, 20));
  near(snap.rows.find((r) => r.model === null).cost, cost(300, 30));
  near(totals(snap.rows).cost, cost(207 + 300 + 9, 50));
});

test('a Codex day that cannot be separated claims no model', async () => {
  // The guess shares a session, and so one cost, with another model.
  const snap = await snapshotOf({ ...codex('2026-03-02', ['gpt-5'], [200, 20]), ...codex('2026-03-02', [300, 30], ['gpt-5-codex'], [9, 0]) });
  assert.deepEqual(brief(snap), [['2026-03-02', 'gpt-5-codex', 'OpenAI', 9, 'priced'], ['2026-03-02', null, 'Unknown', 550, 'estimated']].sort());
});

test('a recorded Codex name stays when ccusage marks it only because the conversation was compacted', async () => {
  const session = (day, model, n) => {
    const at = (sec) => `${day}T12:00:0${sec}.000Z`, usage = { input_tokens: n, cached_input_tokens: 0, output_tokens: 10, reasoning_output_tokens: 0, total_tokens: n + 10 };
    return { [`.codex/sessions/${day.replaceAll('-', '/')}/rollout-${day}T12-00-00-${day}.jsonl`]: [
      { timestamp: at(0), type: 'session_meta', payload: { id: day, timestamp: at(0), cwd: '/w' } }, { timestamp: at(1), type: 'turn_context', payload: { model } },
      { timestamp: at(2), type: 'token_usage_record', payload: { response_id: `r-${day}`, usage } }, { timestamp: at(3), type: 'compacted', payload: { compaction_response_id: `r-${day}` } },
    ].map((r) => JSON.stringify(r)).join('\n') };
  };
  // On these February days ccusage can assume only gpt-5 or gpt-5.3-codex, and in January gpt-5 or gpt-5.2-codex. For those names a guess cannot be ruled out.
  const snap = await snapshotOf({ ...session('2026-02-10', 'gpt-5.2', 100), ...session('2026-02-12', 'gpt-5.2-codex', 200), ...session('2026-02-14', 'gpt-5.3-codex', 300), ...session('2026-01-05', 'gpt-5.2-codex', 400) });
  assert.deepEqual(snap.rows.map((r) => [r.date, r.model, r.total]).sort(), [['2026-01-05', null, 410], ['2026-02-10', 'gpt-5.2', 110], ['2026-02-12', 'gpt-5.2-codex', 210], ['2026-02-14', null, 310]]);
});

test('Codex names are hidden when the reports that reveal guesses fail or are incomplete', async () => {
  const usage = { ...five, totalTokens: 5 }, day = { period: '2026-03-01', agents: [{ agent: 'codex', ...usage, modelBreakdowns: [{ modelName: 'gpt-5', ...five, cost: 1 }] }] };
  const collect = async (daily, sessions) => {
    const { rows: [row], warnings } = await ccusageProvider.collect({ env: engineEnv({ USAGEWELL_DATA_HOME: join(tmpdir(), 'usage-audit-none') }).env, timezone: 'UTC', run: async ([a, b]) => {
      const json = a === 'daily' ? { daily: [day] } : a === 'claude' ? { projects: {} } : b === 'daily' ? daily : sessions;
      if (!json) throw new Error('failed');
      return { json, warnings: [] };
    } });
    return [row.model, row.cost, row.costStatus, warnings.length];
  };
  const report = (model) => ({ daily: [{ date: '2026-03-01', models: { 'gpt-5': model } }] });
  assert.deepEqual(await collect(report({ ...usage, isFallback: false })), ['gpt-5', 1, 'priced', 0]);
  assert.deepEqual(await collect(null), [null, 1, 'estimated', 1]);
  for (const other of [{}, { daily: [] }, { daily: [{ date: '2026-03-01' }] }, report(usage), report({ ...usage, isFallback: true })]) {
    for (const sessions of [null, {}, { sessions: [] }]) assert.deepEqual(await collect(other, sessions), [null, 1, 'estimated', 0]);
  }
  const [row] = entryToRows(entry({ modelName: 'gpt-5', cost: 1 }), '2026-03-01', 'codex', { recorded: new Map() });
  assert.deepEqual([row.model, row.cost, row.costStatus, row.total], [null, 1, 'estimated', 5]);
});

test('names the engine writes for missing models are not models', async () => {
  for (const name of ['unknown', 'claude-unknown', 'gpt-unknown', 'gemini-unknown', 'grok-unknown', 'codebuff-unknown', 'gemini-internal-model', '[openclaw] unknown']) assert.deepEqual([modelName(name), vendorOf(modelName(name))], [null, 'Unknown'], name);
  const snap = await snapshotOf({
    '.qwen/projects/p/chats/s.jsonl': JSON.stringify({ type: 'assistant', uuid: 'u', sessionId: 's', timestamp: '2026-03-01T10:00:00.000Z', usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } }),
    '.factory/sessions/a.settings.json': JSON.stringify({ providerLock: 'anthropic', providerLockTimestamp: '2026-03-01T10:00:00.000Z', tokenUsage: { inputTokens: 100, outputTokens: 50 } }),
  });
  assert.deepEqual(snap.rows.map((r) => [r.source, r.model, r.vendor, r.total]).sort(), [['droid', null, 'Unknown', 150], ['qwen', null, 'Unknown', 15]]);
});

// Found by the independent review of the first fixes.
test('privacy: colons separate private parts too', async () => {
  const names = ['C:Users:Avery:llama3', 'Users:Avery:models:m', 'file:home:avery:llama3', 'bedrock:arn:aws:bedrock:us-east-1:123456789012:llama3', 'openai/gpt-4o-mini-2024-07-18:avery-org::id', 'gpt-4o:ft:avery-org:x',
    'accounts:avery:llama3', 'projects:avery-proj:gemini-2.5-pro', 'azure:avery-resource:gpt-4o', 's3:avery-bucket', 'https:avery.example.com:llama3', 'avery.example.com:8080:llama3', '[pi] bedrock:arn:aws:iam::123456789012:user:avery', 'gpt-5:avery'];
  assert.deepEqual(names.map(modelName), ['llama3', 'Unknown model', 'llama3', 'bedrock:llama3', 'openai/gpt-4o-mini-2024-07-18', 'ft:gpt-4o', 'llama3', 'gemini-2.5-pro', 'azure:gpt-4o', 'Unknown model', 'llama3', 'llama3', 'Unknown model', 'gpt-5']);
  for (const name of ['Users:Avery-o3:models:m', 'home:avery-claude3:m', 'accounts:avery-gpt4:deployments:prod', 'C:Users:gemma3:m', 'org:llama3-corp:custom', 'Users:Avery-o3:8b', 'bedrock:123456789012', 'avery-pc:11434', 'AVERY-LAPTOP:8080', 'ollama/avery-pc:11434', '0a1b2c3d4e5f60718293a4b5c6d7e8f9']) assert.equal(modelName(name), 'Unknown model', name);
  for (const [name, shown] of [['avery-llama3-corp:gpt-5', 'gpt-5'], ['C:\\models\\DeepSeek-R1.gguf', 'DeepSeek-R1.gguf'], ['someorg/Kimi-K2-Instruct', 'Kimi-K2-Instruct'], ['x/MiniMax-M2', 'MiniMax-M2'], ['hf.co/avery/DeepSeek-R1-GGUF:Q4_K_M', 'DeepSeek-R1-GGUF:Q4_K_M'],
    ['moonshotai/kimi-k2:131072', 'moonshotai/kimi-k2'], ['deepseek-r1:nothink', 'deepseek-r1'], ['~gpt-sol-latest', '~gpt-sol-latest'], ['azure/high/1024-x-1024/gpt-image-1', 'azure/gpt-image-1']]) assert.equal(modelName(name), shown);
  for (const [name, shown] of [['gpt-4o:123456789012', 'gpt-4o'], ['avery:qwen3:8b', 'qwen3'], ['deepseek-r1:0528', 'deepseek-r1:0528'], ['mistralai/mistral-nemo:tee', 'mistralai/mistral-nemo:tee']]) assert.equal(modelName(name), shown);
  const snap = await snapshotOf({ '.claude/projects/C--x/s.jsonl': claudeLog(names) });
  assert.equal(totals(snap.rows).total, 2 ** names.length - 1, 'no tokens are lost');
  for (const [where, text] of Object.entries({ snapshot: JSON.stringify(snap), ...await outputs(snap), ...await outputs(snap, ['--model', 'Users:Avery:llama4']) })) assert.doesNotMatch(text, /avery|123456789012/i, where);
  for (const name of ['openai:gpt-5', 'kimi:latest', 'llama3:8b', 'mymodel:8b', 'mixtral:8x7b-instruct-q4_K_M', 'amazon.nova-pro-v1:0:300k', 'claude-opus-4-6@high']) assert.equal(modelName(name), name);
});

test('privacy: a person or server named like a model family is not shown from a path', () => {
  for (const name of ['D:\\Backup\\Gemma Smith', 'D:\\Backup\\Kimi', '/data/Gemma', '//llama-server/', 'x:Gemma Smith', '/home/Gemma 3', 'Users:llama3', 'D:\\Backup\\Gemma Smith (1985)', '/data/Kimi 2024 photos']) assert.equal(modelName(name), 'Unknown model', name);
  for (const [name, shown] of [['D:\\m\\codestral-latest', 'codestral-latest'], ['/data/gemma-3', 'gemma-3'], ['/data/gemini-pro', 'gemini-pro']]) assert.equal(modelName(name), shown);
});

test('very long names are hidden at once', () => {
  const started = performance.now();
  for (const part of [' x', '"', '%25', 'a:', '/']) assert.equal(modelName(`m${part.repeat(50_000)}m`), 'Unknown model');
  assert.ok(performance.now() - started < 500);
});

test('no Codex name that ccusage assumes is ever shown as recorded, in any month or time zone', async () => {
  // One session a day that names only "codex-auto-review", used just after and just before midnight, from before the first change in ccusage's table to today.
  // A new ccusage with another table fails here.
  const files = {}, last = Date.now(), usage = (n) => ({ input_tokens: 100 * n, cached_input_tokens: 0, output_tokens: 10 * n, reasoning_output_tokens: 0, total_tokens: 110 * n });
  for (let t = Date.parse('2025-09-01'); t < last; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10), at = [`${day}T00:10:00.000Z`, `${day}T23:50:00.000Z`];
    files[`.codex/sessions/${day.replaceAll('-', '/')}/rollout-${day}T00-10-00-${day}.jsonl`] = [{ timestamp: at[0], type: 'session_meta', payload: { id: day, timestamp: at[0] } }, { timestamp: at[0], type: 'turn_context', payload: { model: 'codex-auto-review' } },
      ...at.map((timestamp, i) => ({ timestamp, type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: usage(1), total_token_usage: usage(i + 1) } } }))].map((r) => JSON.stringify(r)).join('\n');
  }
  for (const timezone of ['Etc/GMT+12', 'UTC', 'Pacific/Kiritimati']) {
    const snap = await snapshotOf(files, { timezone, now: new Date(last) });
    assert.ok(new Set(snap.rows.map((r) => r.date)).size >= Object.keys(files).length - 1, 'every day is there');
    assert.deepEqual(snap.rows.filter((r) => r.model !== null).map((r) => [r.date, r.model]), [], timezone);
  }
});

/** Codex rows from invented reports: one day per item, all named gpt-5, with 10 input tokens and a cost of 1. */
async function fromReports({ dates = ['2026-03-01'], mark = { isFallback: true }, name = 'gpt-5', daily, sessions, cost = 1 }) {
  const usage = { ...five, inputTokens: 10, totalTokens: 10 }, asked = [];
  const { rows } = await ccusageProvider.collect({ env: engineEnv({ USAGEWELL_DATA_HOME: join(tmpdir(), 'usage-audit-none') }).env, timezone: 'UTC', run: async ([a, b, , since]) => {
    if (a === 'daily') return { json: { daily: dates.map((period) => ({ period, agents: [{ agent: 'codex', ...usage, modelBreakdowns: [{ modelName: name, ...usage, cost }] }] })) }, warnings: [] };
    if (a === 'claude') return { json: { projects: {} }, warnings: [] };
    if (b === 'daily') return { json: { daily: daily ?? dates.map((date) => ({ date, models: { [name]: { ...usage, ...mark } } })) }, warnings: [] };
    asked.push(since);
    return { json: { sessions: sessions ?? [] }, warnings: [] };
  } });
  return { rows: rows.map((r) => [r.date, r.model, r.total]), asked };
}

test('a damaged Codex check report hides only Codex names', async () => {
  for (const daily of [[null], [{ date: '2026-03-01', models: { 'gpt-5': null } }], [{ models: { 'gpt-5': { isFallback: true } } }], [{ date: 'x', models: { 'gpt-5': { isFallback: true } } }], [{ date: '2026-99-99', models: { 'gpt-5': { isFallback: true } } }]]) {
    assert.deepEqual((await fromReports({ daily })).rows, [['2026-03-01', null, 10]]);
  }
});

test('a Codex name without a mark is not trusted, whatever its name', async () => {
  assert.deepEqual((await fromReports({ name: 'gpt-4.1', mark: {} })).rows, [['2026-03-01', null, 10]]);
  assert.deepEqual((await fromReports({ name: 'gpt-4.1' })).rows, [['2026-03-01', 'gpt-4.1', 10]]);
});

test('a mixed Codex day is split only when the sessions account for it exactly', async () => {
  const session = (n, isFallback, costUSD) => ({ costUSD, models: { 'gpt-5': { ...five, inputTokens: n, isFallback } } });
  assert.deepEqual((await fromReports({ sessions: [session(6, false, 0.6), session(4, true, 0.4)] })).rows, [['2026-03-01', 'gpt-5', 6], ['2026-03-01', null, 4]]);
  for (const sessions of [[session(5, false, 0.6), session(4, true, 0.4)], [session(6, false, 0.6), session(4, true, 1.5)], [session(6, false, 0.6), session(4, true)]]) assert.deepEqual((await fromReports({ sessions })).rows, [['2026-03-01', null, 10]]);
});

test('the newest 60 mixed Codex days are looked up', async () => {
  const dates = Array.from({ length: 75 }, (_, i) => new Date(Date.parse('2026-01-01') + i * 86_400_000).toISOString().slice(0, 10));
  assert.deepEqual((await fromReports({ dates })).asked.sort(), dates.slice(15));
});

test('an engine error names no data folder, wherever it is', async () => {
  for (const folder of ['Q:\\Backup\\Avery\\claude', 'Avery', '/Avery']) await assert.rejects(runCcusage(['claude', 'daily'], { env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, USERPROFILE: join(tmpdir(), 'usage-audit-none'), HOME: join(tmpdir(), 'usage-audit-none'), CLAUDE_CONFIG_DIR: folder } }), (e) => !/avery|backup/i.test(e.message));
});
