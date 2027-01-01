// Regression tests: server addresses inside model names. All names are invented; "avery" and "zorblax" mark what is private.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { buildCardData, normalizeOptions, renderCard } from '../src/cards/index.js';
import { run } from '../src/cli/run.js';
import { totals } from '../src/core/aggregate.js';
import { publicModel, UNKNOWN_MODEL } from '../src/core/catalog.js';
import { buildCsv, buildExport } from '../src/core/export.js';
import { collectSnapshot } from '../src/core/snapshot.js';

/** Reads one Claude Code record of 19 tokens per name through the pinned engine. */
async function snapshotOf(names) {
  const home = mkdtempSync(join(tmpdir(), 'usage-names-')), folder = join(home, '.claude', 'projects', 'C--demo');
  try {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 's.jsonl'), names.map((model, i) => JSON.stringify({ type: 'assistant', timestamp: '2026-03-01T10:00:00Z', sessionId: 's', requestId: `r${i}`, version: '2.0.0',
      message: { id: `m${i}`, role: 'assistant', model, usage: { input_tokens: 17, output_tokens: 2 } } })).join('\n'));
    return await collectSnapshot({ env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, USAGEWELL_DATA_HOME: home }, timezone: 'UTC', now: new Date('2026-03-20T12:00:00Z') });
  } finally { rmSync(home, { recursive: true, force: true }); }
}

/** Everything that can leave the app. `typed` is a model name given on the command line, which the output repeats. */
async function outputs(snap, typed) {
  const cli = async (...argv) => {
    let text = '';
    const sink = () => new Writable({ write(chunk, _e, done) { text += chunk; done(); } });
    await run([...argv, '--range', 'all'], { env: { COLUMNS: '200' }, stdout: sink(), stderr: sink(), collect: async () => snap });
    return text;
  };
  const options = normalizeOptions({ stats: ['topModel', 'models'], range: 'all' });
  return { json: JSON.stringify(buildExport(snap)), csv: buildCsv(snap), svg: renderCard(buildCardData(snap, options), options), text: await cli('models'), cliJson: await cli('models', '--json'),
    exported: await cli('export', '--format', 'json'), typed: await cli('models', '--model', typed), typedJson: await cli('models', '--json', '--model', typed), warnings: JSON.stringify([snap.warnings, snap.sources]) };
}

const same = (names) => { for (const name of names) assert.equal(publicModel(name), name); };
const becomes = (shown, names) => { for (const name of names) assert.equal(publicModel(name), shown, name); };
const hidden = (...names) => becomes(UNKNOWN_MODEL, names);

test('privacy: a server address named like a model leaves through no export, card, or command', async () => {
  for (const [name, shown] of [['gpt-5.avery.example:11434', UNKNOWN_MODEL], ['//gpt-5.avery.example', UNKNOWN_MODEL], ['avery.example:11434', UNKNOWN_MODEL], ['local/Profiles/Avery/models/m', UNKNOWN_MODEL], ['gpt-5.avery.example', UNKNOWN_MODEL], ['http://gpt-5-avery:8080/v1/llama3', 'llama3'], ['avery-v1:9', UNKNOWN_MODEL], ['avery.v1:7', UNKNOWN_MODEL], ['llama3-avery/', 'llama3'], ['avery-pc/', UNKNOWN_MODEL], ['openai/us-avery-1/gpt-5', 'openai/gpt-5'], ['http://h/gpt-5-avery-192-168-1-20', 'gpt-5'], ['gpt-5', 'gpt-5']]) {
    const snap = await snapshotOf([name]);
    assert.deepEqual(snap.rows.map((r) => [r.model, r.total]), [[shown, 19]], name);
    const out = await outputs(snap, name);
    for (const [where, text] of Object.entries(out)) assert.doesNotMatch(text, /avery|11434|8080/i, `${name} in ${where}`);
    for (const where of ['json', 'csv', 'svg', 'text', 'cliJson', 'exported']) assert.ok(out[where].toLowerCase().includes((where === 'svg' ? shown.split('/').at(-1) : shown).toLowerCase()), `${shown} in ${where}`); // cards leave out the service
  }
});

test('privacy: a name with a dot that is not a version, maker, or file type is a server', () => {
  hidden('gpt-5.avery.example', 'llama3.home.lan', 'qwen3.tail1234.ts.net', 'gpt-5.avery.internal', 'gpt-5.avery', 'llama3.ai', 'gpt-5.pt', 'openai/gpt-5.avery.example', 'openai:gpt-5.avery.example', 'GPT-5.Avery.EXAMPLE', 'gpt-5.avery.example.', 'gpt-5.1.avery.example',
    'gpt-5%2Eavery%2Eexample', 'gpt-5%252eavery', 'gpt-5\uff0eavery', 'gpt-5\u3002avery', 'gpt-5.xn--avery-1.example', 'xn--gpt-5-avery', 'openai.gpt-5.avery', 'us.openai.avery.example', 'openai.avery', 'us.avery', 'gpt-5.avery.gguf', 'gpt-5.avery.example:8b', 'llama3:8b.avery.example', 'gpt-5.3avery');
  becomes('Fine-tuned model', ['ft:gpt-5.avery.example:org::id']);
  hidden('arn:aws:bedrock:us-east-1:123456789012:gpt-5.avery.example', 'arn:aws:bedrock:us-east-1:123456789012:x/gpt-5.avery.example');
});

test('privacy: a server after a scheme or two slashes is never shown, and what follows is behind something private', () => {
  hidden('//gpt-5-avery', '\\\\gpt-5-avery', '/\\gpt-5-avery', '///gpt-5', '"//gpt-5-avery"', '[pi] //gpt-5', '%2F%2Fgpt-5', '\u2215\u2215gpt-5', 'http://gpt-5', 'http:/gpt-5', 'https:gpt-5', 'https:gpt-5:8080', 'ssh+x://gpt-5', 'http:\\\\gpt-5', 'http%3A//gpt-5', 'HTTP://gpt-5/', 'openai/http://gpt-5', '//gpt-5/avery');
  becomes('gpt-4o', ['//gpt-5-avery/gpt-4o', 'http://gpt-5-avery/v1/gpt-4o', 'http:/gpt-5-avery/gpt-4o', '//gpt-5-avery/gpt-4o-avery', 'https:gpt-5-avery:gpt-4o']);
});

test('privacy: a port, a login, or a numeric address makes a name a server', () => {
  hidden('gpt-5-avery:8080', 'llama3-server:11434', 'llama3:11434', 'gpt-5:80', 'openai/gpt-5-avery:443', 'openai:gpt-5-avery:443', 'gpt-5-avery:8080.', '(gpt-5-avery:8080)', 'gpt-5-avery:8080-x', 'gpt-5-avery:8080v1', 'llama3-avery:1111', 'llama3:1234', 'gpt-5-avery:0');
  hidden('gpt-5@avery', 'avery@gpt-5', 'avery:pw@gpt-5', 'avery@gpt-5:8b', 'avery@us', 'gpt-5-10.0.0.5', '10.0.0.5:llama', 'gpt-5:10.0.0.5', '0xC0A80101', '3232235777', '[fd00::1]:11434', 'fe80::1%25eth0', 'localhost', 'gpt-5.localhost', 'localhost:1');
  becomes('llama3', ['gpt-5-avery:8080:llama3', '10.0.0.5:llama3', '[fd00::1]:11434/llama3', 'avery:pw@gpt-5/llama3', 'avery.example:llama3']);
});

test('privacy: near address or path syntax, only public words of a name are shown', () => {
  for (const [name, shown] of [['/srv/avery/avery-llama-3-avery.gguf', 'llama-3'], ['http://x/gpt-5-avery', 'gpt-5'], ['gpt-5-avery@us', 'gpt-5'], ['gpt-5-avery:team', 'gpt-5'], ['gpt-5-avery?key=1', 'gpt-5'], ['gpt-5-avery#1', 'gpt-5'], ['ft:gpt-5-avery:org', 'ft:gpt-5'], ['gpt-5-avery.ft-wayne.example', 'ft:gpt-5'],
    ['x/gemma-3-avery:8b-avery', 'gemma-3'], ['x/gpt-5-8005551234', 'gpt-5'], ['x/averygpt-5', UNKNOWN_MODEL], ['x/DeepSeek-R1-Distill-Qwen-8B-GGUF:Q4_K_M', 'DeepSeek-R1-Distill-Qwen-8B-GGUF:Q4_K_M']]) assert.equal(publicModel(name), shown, name);
});

test('privacy: a slash at the end is path syntax too', () => {
  hidden('avery-pc/', 'avery-pc//', 'avery-pc\\', 'avery-pc%2F', 'avery-pc/./', 'avery/..', 'ollama/avery-pc/', 'models--avery', 'openai:models--avery');
  becomes('llama3', ['llama3-avery/', 'llama3-avery\\\\', 'llama3-avery%252F', 'llama3-avery/ ', 'llama3/', 'models--llama3-avery']);
  becomes('openai/gpt-5', ['openai/gpt-5-avery/', 'openai/gpt-5/']);
});

test('privacy: a private folder that looks like a cloud region is not shown', () => {
  becomes('openai/gpt-5', ['openai/us-avery-1/gpt-5', 'openai/eu-avery-2/gpt-5-avery', 'openai/us-gov-avery-1/gpt-5']);
  same(['bedrock/us-gov-west-1/claude-3-haiku', 'bedrock/ap-southeast-2/claude-3-haiku', 'bedrock/eu-central-1/claude-3-haiku']);
});

test('privacy: near address or path syntax, numbers are shown only as a version and a date', () => {
  becomes('gpt-5', ['192-168-1-20', '10-0-0-5', '10.0.5', '1234-5678-9012', '1-800-555-1234', '5551234', '192', '192-168-1-20b', '1-2-3b', 'k5551234', '2025-08-07-1234'].map((n) => `http://x/gpt-5-${n}`));
  becomes('gpt-5', ['gpt-5-192-168-1-20/', 'gpt-5-192-168-1-20:team', 'x/gpt-5_192_168_1_20', 'x/gpt-5 192 168 1 20']);
  becomes('llama-3-chat', ['x/llama-3-chat-4096']);
  hidden('x/gpt-508-8b', 'qwen308-8b/', 'x/10-0-0-5-llama-3');
  for (const name of ['dolphin-2.9.1-llama-3-70b', 'jamba-large-1.7-2025-07', 'gpt-4o-2024-08-06', 'gpt-5-1-2025-11-13', 'claude-3-5-sonnet-20241022', 'claude-opus-4-1-20250805', 'gpt-4-1106-preview', 'gemini-2.5-flash-preview-09-2025', 'gemini-1.5-pro-001', 'glm-4-32b-0414-128k', 'mistral-large-2411', 'wizardlm-2-8x22b', 'LFM2.5-1.2B-Instruct', 'qwen3.8-2.4t-a95b', 'llama-3.1-8b-instruct', 'qwen3-30b-a3b-2507-4bit', 'FLUX.1.1-pro'])
    assert.equal(publicModel(`http://x/${name}`), name);
});

test('privacy: a shortened name is always one piece of the original', () => {
  const parts = ['gpt-5', 'llama', 'qwen3', 'claude', 'sonnet', 'avery', '1', '2.5', '1.2b', '10', '192', '168', '8b', '2025', '07', '0528', '20250805', 'v2', '2.9.1', 'chat', '4096'];
  let seed = 9;
  const next = (n) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >>> 8) % n;
  for (let i = 0; i < 30_000; i++) {
    const name = Array.from({ length: 2 + next(6) }, () => parts[next(parts.length)] + '-._ '[next(4)]).join('').slice(0, -1), shown = publicModel(`http://x/${name}`);
    assert.ok(shown === UNKNOWN_MODEL || name.includes(shown), `${name} became ${shown}`);
    assert.doesNotMatch(shown, /avery|192|168(?!\d)|4096/, name);
  }
});

test('privacy: one digit after a public name is a tag, not a port', () => {
  same(['qwen3-coder:2', 'qwen3-8b:3', 'gpt-oss-20b:2', 'gemma-3-12b-it:2', 'qwen/qwen3-coder-30b:2', 'qwen3:4.5']);
  // A private label that ends in a revision is not a public name.
  hidden('avery-v1:9', 'avery.v1:7', 'avery-v1:0', 'avery-v1:80', 'avery-v1:11434', '//avery-v1:9', 'http://avery-v1:9', 'openai/avery-v1:9', 'openai:avery-v1:9', 'AVERY-V1:9', 'avery-v1%3A9', 'gpt-5-avery-v1:9', 'us.anthropic.avery-v1:0', 'openai.gpt-5-avery-v1:9');
  same(['twelvelabs.pegasus-1-2-v1:0', 'us.twelvelabs.marengo-embed-3-0-v1:0', 'stability.stable-image-inpaint-v1:0', 'bedrock/us-gov-west-1/amazon.nova-2-multimodal-embeddings-v1:0', 'anthropic.claude-v2:1']);
  hidden('gpt-5-avery:2', 'avery-pc2:9', 'gpt-5-avery:80.1', 'gpt-5-avery:8080.1b', 'gpt-5-avery:443a', 'gpt-5-avery:8080.1');
});

test('privacy: names of public models and their tags do not change', () => {
  same(['solar:10.7b', 'solar:10.7b-instruct-v1-q4_K_M', 'moondream:1.8b', 'exaone3.5:2.4b', 'deepcoder:1.5b', 'twelvelabs.pegasus-1-2-v1:0', 'deepseek-r1:0528', 'kimi-k2:0905', 'mistral:2407', 'llama3:8b', 'qwen3-coder:free', 'amazon.nova-pro-v1:0:300k', 'mixtral:8x7b-instruct-q4_K_M', 'gpt-oss:120b-cloud', 'openai:gpt-5', 'mistralai/mistral-nemo:tee', 'claude-3-7-sonnet:thinking',
    'gpt-4.1', 'gpt-5.1-codex-max', 'gpt-4o-2024-08-06', 'gpt-3.5-turbo-0125', 'o3', 'claude-3.5-sonnet', 'claude-opus-4-6[1m]', 'claude-opus-4-5@20251101', 'claude-haiku-4-5@us', 'vertex_ai/codestral@2405', 'Claude Haiku 4.5', 'Gemini 2.5 Pro (High)', 'gemini-2.5-flash-lite', 'glm-4.5v', 'qwen2.5vl', 'phi3.5',
    'us.anthropic.claude-sonnet-4-20250514-v1:0', 'global.anthropic.claude-haiku-4-5', 'anthropic.claude-v2:1', 'us-gov.openai.gpt-oss-120b-1:0', 'deepseek.r1-v1:0', 'deepseek.v3.2', 'mistral.mistral-7b-instruct-v0:2', 'cohere.embed-v4:0', 'cohere.rerank-v3-5:0', 'stability.sd3-5-large-v1:0', 'system.ai.claude-fable-5-2', 'bedrock/us-east-1/anthropic.claude-v2:1',
    'Meta-Llama-3.1-8B-Instruct.Q4_K_M.gguf', 'mistral-7b-instruct-v0.2.Q8_0.gguf', 'llama-3.1-8b.i1-Q4_K_M.gguf', 'qwen3-8b.f16.gguf', 'FLUX.1-schnell', 'black-forest-labs/FLUX.1.1-pro', 'openrouter/x-ai/grok-4.1-fast', 'llama.cpp/qwen3-8b', 'Qwen/Qwen2.5-Coder-32B-Instruct',
    // A private word without address or path syntax is a documented limitation.
    'avery-llama-3', 'avery', 'ollama/avery', 'avery-llama-3:latest']);
  assert.equal(publicModel('moonshotai/kimi-k2:131072'), 'moonshotai/kimi-k2');
  assert.equal(publicModel('thinkingmachines/Inkling:peft:262144'), 'thinkingmachines/Inkling');
});

/** Invented addresses. Each has at least one sign of a server, a login, or a path. */
function* addresses(count) {
  let seed = 5;
  const pick = (list) => list[((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >>> 8) % list.length];
  const families = ['gpt-5', 'llama3', 'claude-sonnet-4', 'qwen3', 'gemma-3', 'o3', 'mistral', 'kimi-k2', 'deepseek-r1', 'openai.gpt-5', 'us.anthropic.claude-opus-4', 'gpt-4.1'];
  const hosts = [(f) => `${f}.zorblax.example`, (f) => `${f}.zorblax`, (f) => `zorblax.${f}.lan`, (f) => `${f}-zorblax.ts.net`, (f) => `${f}.ZORBLAX.internal.`, (f) => `${f}.xn--zorblax-1.example`, (f) => `zorblax-${f}`, (f) => `${f}-zorblax`, () => 'zorblax', (f) => `${f}.1.zorblax.home`];
  const schemes = ['', '//', '\\\\', '/\\', '///', 'http://', 'https:/', 'https:', 'HTTP:\\\\', 'ssh+git://', 'grpc://', 'file://'], ports = ['', ':80', ':443', ':1234', ':8080', ':11434', ':65535', ':08080'];
  const logins = ['', 'zorblax@', 'zorblax:pw@', 'gpt-5:zorblax@', 'gpt-5-zorblax@'], services = ['', '', 'openai/', 'openrouter/openai/', 'ollama/', 'openai:', '[pi] ', 'bedrock/us-east-1/', 'ft:', 'bedrock:arn:aws:bedrock:us-east-1:123456789012:'];
  const paths = [() => '', () => '/', () => '/', () => '//', () => '/./', () => '/v1', () => '/zorblax', (f) => `/${f}`, (f) => `/v1/${f}-zorblax`, (f) => `:${f}`, (f) => `/zorblax/${f}:8b`, (f) => `?model=${f}-zorblax`, () => '#zorblax', () => ':8b', () => ':latest', (f) => `\\${f}.gguf`];
  const encodings = [(t) => t, (t) => t, (t) => t.toUpperCase(), (t) => t.replaceAll('.', '%2e'), (t) => t.replaceAll('/', '%2F').replaceAll(':', '%3A'), (t) => t.replaceAll('/', '%252F').replaceAll('.', '%252E'), (t) => t.replaceAll('/', '\u2215').replaceAll('.', '\uff0e'), (t) => t.replaceAll(':', '\uff1a').replaceAll('@', '%40'), (t) => t.replaceAll('zorblax', 'zor\u200bblax'), (t) => ` "${t}" `];
  for (let made = 0; made < count;) {
    const family = pick(families), index = pick([...hosts.keys()]), [scheme, login, port] = [pick(schemes), pick(logins), pick(ports)];
    const path = pick(paths)(pick(families));
    if (index >= 6 && index <= 8 && !scheme && !login && !port && !/^[/\\]/.test(path)) continue; // no address syntax: a documented limitation
    made++;
    yield pick(encodings)(pick(services) + scheme + login + hosts[index](family) + port + path);
  }
}

test('privacy: no generated server address keeps a private part, and cleaning is stable', () => {
  const seen = new Set(), names = new Set(addresses(60_000));
  assert.ok(names.size > 40_000, `only ${names.size} different names`);
  for (const name of names) {
    const shown = publicModel(name);
    assert.doesNotMatch(shown, /zor|blax|example|\.lan|\.ts|internal|home|123456789012|:\d{2,5}$/i, name);
    assert.equal(publicModel(shown), shown, name);
    seen.add(shown.toLowerCase());
  }
  for (const useful of ['gpt-5', 'llama3', 'us.anthropic.claude-opus-4', 'qwen3.gguf', 'gemma-3:8b', 'ft:gpt-5']) assert.ok(seen.has(useful), `${useful} is kept`);
});

test('privacy: generated server addresses lose no tokens and reach no output', async () => {
  const names = [...new Set(addresses(400))], snap = await snapshotOf(names);
  assert.equal(totals(snap.rows).total, 19 * names.length);
  for (const [where, text] of Object.entries(await outputs(snap, names[0]))) assert.doesNotMatch(text, /zor|blax/i, where);
});

test('odd names of the longest checked length are cleaned at once', () => {
  for (const unit of ['1.', 'r1-', 'r1.', 'a.', 'a:', '1:', 'gpt-', 'us.', '[1m]', '@', '-', '%25']) for (const start of ['', 'gpt-5-', '/x/']) for (const end of ['', '!', ':0528', '!:0528', '@us']) {
    const name = (start + unit.repeat(300)).slice(0, 300 - end.length) + end, began = performance.now();
    publicModel(name);
    assert.ok(performance.now() - began < 250, name);
  }
});
