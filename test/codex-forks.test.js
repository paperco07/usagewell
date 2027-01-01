// Forked Codex sessions. Every expected number is the sum of the requests listed in T, counted once each by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync } from 'node:zlib';
import { runCcusage } from '../src/core/ccusage.js';
import { ccusageProvider } from '../src/core/providers/ccusage.js';
import { removed, repairForks } from '../src/core/providers/codex-forks.js';
import { collectSnapshot } from '../src/core/snapshot.js';

const id = (n) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const u = (i, c, o) => ({ input_tokens: i, cached_input_tokens: c, output_tokens: o, reasoning_output_tokens: 0, total_tokens: i + o });
// One request each. The original session P holds a, b, c = 1100 + 2200 + 3300 = 6600 tokens. d to g belong to forks.
const T = {
  a: ['2026-03-01T10:01:00.000Z', u(1000, 0, 100)], b: ['2026-03-01T10:02:00.000Z', u(2000, 500, 200)], c: ['2026-03-01T10:03:00.000Z', u(3000, 1000, 300)],
  d: ['2026-03-02T11:05:00.000Z', u(4000, 2000, 400)], // 4400
  e: ['2026-03-03T12:05:00.000Z', u(5000, 2500, 500)], // 5500
  f: ['2026-03-04T13:05:00.000Z', u(6000, 3000, 600)], // 6600
};
const P = 1, F1 = 2, F2 = 3, G = 4;
const at = { [P]: '2026-03-01T10:00:00.000Z', [F1]: '2026-03-02T11:00:00.000Z', [F2]: '2026-03-03T12:00:00.000Z', [G]: '2026-03-04T13:00:00.000Z' };
const row = (timestamp, type, payload) => ({ timestamp, type, payload });
const later = (ts, ms) => new Date(Date.parse(ts) + ms).toISOString();
const plus = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + b[k]]));

/**
 * `lineage` is the session, then every ancestor whose first line was copied into it. As in real records, every turn has an id,
 * which a copy keeps, and a copy has the time of the fork. Older records have no ids: `turns: false`.
 */
function log(lineage, copied, own, { stamp = 'fork', step = 1, origins = true, spawned = false, threads = false, turns = true, own: ownModel = 'gpt-5' } = {}) {
  const [self, from] = lineage, start = at[self];
  const link = (n, parent) => (!parent ? {} : spawned && n === self ? { source: { subagent: { thread_spawn: { parent_thread_id: id(parent), depth: 1 } } } } : { forked_from_id: id(parent) });
  const metas = lineage.map((n, i) => row(start, 'session_meta', { id: id(n), timestamp: at[n], cwd: '/secret/path', instructions: 'SECRET-PROMPT-MARKER', ...link(n, lineage[i + 1]) }));
  const out = [...(origins ? metas : metas.slice(0, 1)), row(start, 'turn_context', { model: 'gpt-5', user_instructions: 'SECRET-PROMPT-MARKER' })];
  let total = u(0, 0, 0);
  const add = (ts, k, thread, model = 'gpt-5') => {
    if (turns) out.push(row(ts, 'turn_context', { model, turn_id: `turn-${k}` }));
    total = plus(total, T[k][1]);
    if (threads) out.push(row(ts, 'token_usage_record', { thread_id: id(thread), response_id: `resp_${k}`, usage: T[k][1] }));
    out.push(row(ts, 'event_msg', { type: 'token_count', info: { last_token_usage: T[k][1], total_token_usage: total } }));
    out.push(row(ts, 'event_msg', { type: 'token_count', info: { last_token_usage: T[k][1], total_token_usage: total } })); // repeated snapshot
  };
  copied.forEach((k, i) => add(stamp === 'fork' ? later(start, (i + 1) * step) : T[k][0], k, from));
  for (const k of own) { if (!turns) out.push(row(T[k][0], 'turn_context', { model: ownModel })); out.push(row(T[k][0], 'response_item', { type: 'message', content: 'SECRET-PROMPT-MARKER' })); add(T[k][0], k, self, ownModel); }
  return out.map((o) => JSON.stringify(o)).join('\n') + '\n';
}
const path = (n, dir = `sessions/2026/03/0${n}`) => `.codex/${dir}/rollout-2026-03-0${n}T10-00-00-${id(n)}.jsonl`;
const abc = ['a', 'b', 'c'];
const parent = log([P], [], abc), fork1 = (o) => log([F1, P], abc, ['d'], o), fork2 = (o) => log([F2, P], abc, ['e'], o);

async function withHome(files, check, extra = {}) {
  const home = mkdtempSync(join(tmpdir(), 'usage-fork-test-'));
  try {
    for (const [rel, body] of Object.entries(files)) { mkdirSync(dirname(join(home, rel)), { recursive: true }); writeFileSync(join(home, rel), body); }
    const env = { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, USERPROFILE: home, HOME: home, ...extra };
    await check(env, home);
  } finally { rmSync(home, { recursive: true, force: true }); }
}
const engine = (timezone = 'UTC') => (env) => runCcusage(['daily', '--by-agent'], { env, timezone });
const days = (r) => Object.fromEntries(r.json.daily.map((d) => [d.period, d.agents.reduce((n, a) => n + a.totalTokens, 0)]));
const total = (r) => Object.values(days(r)).reduce((a, b) => a + b, 0);
const cost = (r) => Math.round(r.json.daily.flatMap((d) => d.agents).flatMap((a) => a.modelBreakdowns).reduce((n, m) => n + m.cost, 0) * 1e6);

/** Runs a check on each item, several at a time. */
const all = (items, check) => { const queue = [...items.entries()]; return Promise.all(Array.from({ length: 8 }, async () => { for (let next; (next = queue.shift());) await check(next[1], next[0]); })); };

async function notRebuilt(env) {
  let runs = 0; // counted, because an error thrown by run() is caught
  assert.deepEqual(await repairForks(env, () => { runs++; }), { uncertain: true });
  assert.equal(runs, 0);
}

/** A session with requests of any size: [size, turn, milliseconds after its start, or a date]. The total is 1100 times the size. No turn: no id.
 * `threads` lists the owner that newer versions write before each request. `null` writes none. `settings` does so in another kind of line. */
function session(lineage, requests, { threads = null, before = 0, last = true, sum = true, spawned = false, settings = [] } = {}) {
  const start = Date.parse(at[lineage[0]]), stamp = (ms) => new Date(typeof ms === 'number' ? start + ms : ms).toISOString();
  const out = lineage.map((n, i) => row(at[lineage[0]], 'session_meta', { id: id(n), timestamp: at[n], ...(!lineage[i + 1] ? {} : spawned && !i ? { source: { subagent: { thread_spawn: { parent_thread_id: id(lineage[1]), depth: 1 } } } } : { forked_from_id: id(lineage[i + 1]) }) }));
  let total = u(before * 1000, 0, before * 100);
  requests.forEach(([size, turn, ms], i) => {
    const usage = u(size * 1000, 0, size * 100);
    total = plus(total, usage);
    if (turn !== undefined) out.push(row(stamp(ms), 'turn_context', { model: 'gpt-5', ...(turn ? { turn_id: turn } : {}) }));
    if (settings[i]) out.push(row(stamp(ms), 'event_msg', { type: 'thread_settings_applied', thread_id: id(settings[i]), thread_settings: {} }));
    if (threads?.[i] !== undefined) out.push(row(stamp(ms), 'token_usage_record', { ...(threads[i] ? { thread_id: id(threads[i]) } : {}), response_id: `resp_${turn}`, usage }));
    out.push(row(stamp(ms), 'event_msg', { type: 'token_count', info: { ...(last ? { last_token_usage: usage } : {}), ...(sum ? { total_token_usage: total } : {}) } }));
  });
  return out.map((o) => JSON.stringify(o)).join('\n') + '\n';
}

/** Engine alone, then after the repair. `before` documents how far ccusage 20.1.7 is off without it.
 * `others`: another family needs no correction, so ccusage still warns about it, and the app drops that warning. */
const scenario = (name, files, { truth, before = truth, warns = true, reruns = before !== truth, uncertain = false, others = false }) => test(name, () => withHome(files, async (env) => {
  const first = await engine()(env);
  assert.equal(total(first), before, 'engine alone');
  assert.equal(first.warnings.some((w) => /forked session/.test(w)), warns);
  if (!warns) return;
  const fixed = await repairForks(env, engine());
  assert.equal(Boolean(fixed.result), reruns);
  assert.equal(total(fixed.result ?? first), truth, 'after the repair');
  assert.equal(fixed.uncertain, uncertain);
  if (fixed.result && !uncertain && !others) assert.deepEqual(fixed.result.warnings, []);
}));

// ccusage alone is right in these cases.
scenario('a session with repeated snapshots counts each request once', { [path(P)]: parent }, { truth: 6600, warns: false });
scenario('a session in both the active and archived folder counts once', { [path(P)]: parent, [path(P, 'archived_sessions')]: parent }, { truth: 6600, warns: false });
scenario('forks beside their original count the copy once', { [path(P)]: parent, [path(F1)]: fork1(), [path(F2)]: fork2() }, { truth: 6600 + 4400 + 5500, warns: false });
scenario('a fork of an archived original counts the copy once', { [path(P, 'archived_sessions')]: parent, [path(F1)]: fork1() }, { truth: 6600 + 4400, warns: false });
// The copy is the only remaining record of a, b, and c, and is counted once. Nothing needs correcting.
scenario('one fork of a missing original is already right', { [path(F1)]: fork1() }, { truth: 6600 + 4400 });
scenario('a fork of a fork of a missing original is already right', { [path(F1)]: fork1(), [path(G)]: log([G, F1, P], [...abc, 'd'], ['f']) }, { truth: 6600 + 4400 + 6600 });
scenario('a subagent that copied nothing is already right', { [path(F1)]: log([F1, P], [], ['d'], { spawned: true, origins: false }) }, { truth: 4400 });
// Copies that kept their old times are identical records, which ccusage recognizes by itself.
scenario('two forks with unchanged times are already right', { [path(F1)]: fork1({ stamp: 'old' }), [path(F2)]: fork2({ stamp: 'old' }) }, { truth: 16500 });
scenario('and without turn ids', { [path(F1)]: fork1({ stamp: 'old', turns: false }), [path(F2)]: fork2({ stamp: 'old', turns: false }) }, { truth: 16500 });

// ccusage alone counts a copy twice in these cases.
scenario('two forks of a missing original', { [path(F1)]: fork1(), [path(F2)]: fork2() }, { truth: 6600 + 4400 + 5500, before: 16500 + 6600 });
scenario('two forks made at different points share only the first part', { [path(F1)]: fork1(), [path(F2)]: log([F2, P], ['a', 'b'], ['e']) }, { truth: 16500, before: 16500 + 1100 + 2200 });
scenario('three forks of a missing original', { [path(F1)]: fork1(), [path(F2)]: fork2(), [path(G)]: log([G, P], abc, ['f']) }, { truth: 16500 + 6600, before: 16500 + 6600 + 2 * 6600 });
scenario('two subagents that copied a missing original', { [path(F1)]: fork1({ spawned: true }), [path(F2)]: fork2({ spawned: true }) }, { truth: 16500, before: 23100 });
// F1 is missing. G copied a, b, c, d from it, and a, b, c are also in P.
scenario('a missing session between an original and a fork', { [path(P)]: parent, [path(G)]: log([G, F1, P], [...abc, 'd'], ['f']) }, { truth: 6600 + 4400 + 6600, before: 17600 + 6600 });
// P and F1 are missing. F2 copied a, b, c from P; G copied a, b, c, d from F1.
scenario('a missing chain with forks at two levels', { [path(F2)]: fork2(), [path(G)]: log([G, F1, P], [...abc, 'd'], ['f']) }, { truth: 6600 + 4400 + 5500 + 6600, before: 23100 + 6600 });
scenario('compressed records', { [`${path(F1)}.zst`]: zstdCompressSync(fork1()), [`${path(F2)}.zst`]: zstdCompressSync(fork2()) }, { truth: 16500, before: 23100 });
scenario('a newer version that marks whose request it was, before the first new request', { [path(F1)]: log([F1, P], abc, [], { threads: true }), [path(F2)]: log([F2, P], abc, [], { threads: true }) }, { truth: 6600, before: 13200 });

// Without turn ids nothing proves that equal requests are copies. They stay counted, with a warning. The first number is what a perfect count would give.
for (const [perfect, before, name, files] of [
  [16500, 23100, 'two forks of a missing original', { [path(F1)]: fork1({ turns: false }), [path(F2)]: fork2({ turns: false }) }],
  [16500, 23100, 'two forks, ids in one of them', { [path(F1)]: fork1(), [path(F2)]: fork2({ turns: false }) }],
  [16500, 23100, 'two forks, old times in one of them', { [path(F1)]: fork1({ turns: false, stamp: 'old' }), [path(F2)]: fork2({ turns: false }) }],
  [17600, 24200, 'a missing session between an original and a fork', { [path(P)]: log([P], [], abc, { turns: false }), [path(G)]: log([G, F1, P], [...abc, 'd'], ['f'], { turns: false }) }],
]) {
  assert.ok(before > perfect);
  scenario(`without turn ids: ${name}`, files, { truth: before, before, reruns: false, uncertain: true });
}
// The lines of a copy are written at once. When they are not, the ids could be those of a turn whose own first line is missing.
scenario('a copy that takes two seconds without a pause', { [path(F1)]: fork1({ step: 700 }), [path(F2)]: fork2({ step: 700 }) }, { truth: 16500, before: 23100 });
scenario('a slow copy is left as counted and reported', { [path(F1)]: fork1({ step: 1500 }), [path(F2)]: fork2({ step: 1500 }) }, { truth: 23100, before: 23100, reruns: false, uncertain: true });
scenario('a missing original of unknown origin is reported', { [path(F1)]: fork1({ origins: false }) }, { truth: 11000, uncertain: true });
// Lines 6 and 9 start the turns of b and c. The turn of b is still certain, because c follows it. Nothing follows c.
const cutLine = (n) => fork2().split('\n').map((l, i) => (i === n ? l.slice(0, 60) : l)).join('\n');
scenario('a damaged line before a proven request changes nothing', { [path(F1)]: fork1(), [path(F2)]: cutLine(6) }, { truth: 16500, before: 23100 });
scenario('a damaged line that leaves a copy unproven is reported', { [path(F1)]: fork1(), [path(F2)]: cutLine(9) }, { truth: 16500 + 3300, before: 23100, uncertain: true });
scenario('a fork whose first line is damaged is reported', { [path(F1)]: fork1(), [path(F2)]: `{"broken\n${fork2().split('\n').slice(1).join('\n')}` }, { truth: 23100, before: 23100, reruns: false, uncertain: true });
scenario('an original with an unknown first line is reported', { [path(P)]: `{"id":"old"}\n${parent.split('\n').slice(1).join('\n')}`, [path(F1)]: fork1() }, { truth: 11000 + 6600, before: 11000 + 6600, reruns: false, uncertain: true });
scenario('a subagent that copied a missing original of unknown origin is reported', { [path(F1)]: fork1({ spawned: true, origins: false }) }, { truth: 11000, uncertain: true });
scenario('missing originals that name each other are reported', Object.fromEntries([F1, F2].map((n) => [path(n), (n === F1 ? fork1 : fork2)().replace(/^(.*\n)(.*\n)/, (_, own, first) => {
  const link = (a, b) => JSON.stringify({ ...JSON.parse(first), payload: { id: id(a), forked_from_id: id(b) } }) + '\n';
  return own + link(P, 9) + link(9, P);
})])), { truth: 16500, before: 23100, uncertain: true });
scenario('an original whose first line is damaged is reported', { [path(P)]: `{"broken\n${parent.split('\n').slice(1).join('\n')}`, [path(F1)]: fork1(), [path(F2)]: fork2() },
  { truth: 16500 + 6600, before: 16500 + 2 * 6600, uncertain: true }); // ccusage cannot connect the damaged original to anything

// F2 is a subagent that copied only the second request, with running totals that start again at zero.
scenario('a copy with other running totals is reported', { [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 't2', 2]]), [path(F2)]: session([F2, P], [[2, 't2', 1], [5, 't3', 5000]], { spawned: true }) },
  { truth: 1100 * 10, before: 1100 * 10, reruns: false, uncertain: true });
// A compatibility check. Codex keeps turn ids in copies. If a version wrote new ones, nothing would show that t1a and t1b
// are the same request (a perfect count is 9900), and merging them by equal counts would lose real requests. See docs/LIMITATIONS.md.
scenario('a copy whose turn id was rewritten is counted again, without a warning', { [path(F1)]: session([F1, P], [[1, 't1a', 1], [4, 'own-2', 800]]), [path(F2)]: session([F2, P], [[1, 't1b', 1], [4, 'own-3', 900]]) },
  { truth: 11000, before: 11000, reruns: false });
scenario('two equal requests in one copied turn need no warning', { [path(F1)]: session([F1, P], [[1, 't1', 1], [1, undefined, 2], [4, 't2', 5000]]), [path(F2)]: session([F2, P], [[1, 't1', 1], [5, 't3', 5000]]) },
  { truth: 1100 * 11, before: 1100 * 12 });

// Requests with equal counts. The ids tell which of them are the same, whatever the delay.
const equal = (n, delay, ids = true) => session([n, P], [[1, ids ? 't1' : null, 1], [4, ids ? `own-${n}` : null, delay]]);
for (const delay of [0, 1, 50, 129, 900, 1000, 1001, 2500, 300_000]) {
  scenario(`two forks each send an equal request ${delay} ms after they began`, { [path(F1)]: equal(F1, delay), [path(F2)]: equal(F2, delay) }, { truth: 1100 + 2 * 4400, before: 2 * 1100 + 2 * 4400 });
  scenario(`the same at ${delay} ms, without ids`, { [path(F1)]: equal(F1, delay, false), [path(F2)]: equal(F2, delay, false) }, { truth: 11000, before: 11000, reruns: false, uncertain: true });
}
scenario('equal requests, ids in one fork only', { [path(F1)]: equal(F1, 900), [path(F2)]: equal(F2, 900, false) }, { truth: 11000, before: 11000, reruns: false, uncertain: true });
// Both requests lack the line that starts their turn, so they seem to belong to the copied turn t1.
scenario('equal requests whose turn has no first line are kept', { [path(F1)]: session([F1, P], [[1, 't1', 1], [4, undefined, 2500]]), [path(F2)]: session([F2, P], [[1, 't1', 1], [4, undefined, 2500]]) },
  { truth: 1100 + 2 * 4400, before: 2 * 1100 + 2 * 4400, uncertain: true });
test('a damaged first line of a turn does not make two requests one', () => {
  const cut = (n) => equal(n, 5).split('\n').map((l) => (l.includes(`own-${n}`) ? l.slice(0, 60) : l)).join('\n');
  return withHome({ [path(F1)]: cut(F1), [path(F2)]: cut(F2) }, async (env) => {
    const { result, uncertain } = await repairForks(env, engine());
    assert.equal(total(result), 9900);
    assert.equal(uncertain, true);
  });
});
scenario('three forks that agree on one, two, and three requests', {
  [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 't2', 2], [3, 't3', 3], [4, 'x1', 900]]), [path(F2)]: session([F2, P], [[1, 't1', 1], [2, 't2', 2], [4, 'x2', 900]]),
  [path(G)]: session([G, P], [[1, 't1', 1], [2, 't2', 2], [3, 't3', 3], [4, 'x3', 900]]) }, { truth: 1100 * (1 + 2 + 3 + 4 + 4 + 4), before: 1100 * (10 + 7 + 10) });
// The third fork copied only t1. Its own request looks like t2, so ccusage would remove it if the original held t2.
scenario('an original ends before a request that ccusage would mistake', {
  [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 't2', 2], [4, 'x1', 900]]), [path(F2)]: session([F2, P], [[1, 't1', 1], [2, 't2', 2], [4, 'x2', 900]]),
  [path(G)]: session([G, P], [[1, 't1', 1], [2, 'x3', 0]]) }, { truth: 1100 * (1 + 2 + 4 + 4 + 2 + 2), before: 1100 * (7 + 7 + 3), uncertain: true }); // t2 stays counted twice
// F1 and F2 prove the second request of t1. The one of the third fork has the same counts, but nothing proves it.
const both = (n) => session([n, P], [[1, 't1', 1], [2, undefined, 2], [4, `x${n}`, 900]]);
scenario('a later request without a turn of its own is not taken for a proven one', { [path(F1)]: both(F1), [path(F2)]: both(F2), [path(G)]: session([G, P], [[1, 't1', 1], [2, undefined, 2500]]) },
  { truth: 1100 * (1 + 2 + 4 + 4 + 2 + 2), before: 1100 * (7 + 7 + 3), uncertain: true });
scenario('three forks, ids missing in one', { [path(F1)]: both(F1), [path(F2)]: both(F2), [path(G)]: session([G, P], [[1, null, 1], [2, null, 900]]) }, { truth: 1100 * 17, before: 1100 * 17, reruns: false, uncertain: true });
// Records without running totals, with two equal requests in one turn, and records with nothing else.
const twice = (n, turn, size, options) => session([n, P], [[1, turn, 1], [1, undefined, 2], [size, turn && `x${n}`, 900]], options);
for (const options of [{ sum: false }, { last: false }]) scenario(`records with ${options.sum === false ? 'no running' : 'only running'} totals`, { [path(F1)]: twice(F1, 't1', 4, options), [path(F2)]: twice(F2, 't1', 4, options) }, { truth: 1100 * (2 + 8), before: 1100 * 12 });
scenario('records without running totals and without ids', { [path(F1)]: twice(F1, null, 4, { sum: false }), [path(F2)]: twice(F2, 't1', 5, { sum: false }) }, { truth: 1100 * 13, before: 1100 * 13, reruns: false, uncertain: true });
scenario('one fork copied one of two equal requests', { [path(F1)]: twice(F1, 't1', 4, { sum: false }), [path(F2)]: session([F2, P], [[1, 't1', 1], [5, 'x2', 900]], { sum: false }) }, { truth: 1100 * (2 + 4 + 5), before: 1100 * (6 + 6) });
// The original sent t2 after the third fork was made, so ccusage does not compare the two.
at[8] = '2026-03-01T14:00:00.000Z';
scenario('an original sent an equal request after the fork', { [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 't2', 2]]), [path(F2)]: session([F2, P], [[1, 't1', 1], [2, 't2', 2]]), [path(8)]: session([8, P], [[1, 't1', 1], [2, 'x8', 900]]) },
  { truth: 1100 * (3 + 2), before: 1100 * 9 });
scenario('the same when only one fork has the second request', {
  [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 't2', 2], [4, 'x1', 900]]), [path(G)]: session([G, P], [[1, 't1', 1], [2, 'x3', 0]]) }, { truth: 1100 * (1 + 2 + 4 + 2), before: 1100 * (7 + 3) });
scenario('a copy that holds only the end of the original', { // as after Codex shortened a conversation
  [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 't2', 2], [3, 't3', 3], [4, 'x1', 900]]), [path(F2)]: session([F2, P], [[1, 't1', 1], [2, 't2', 2], [3, 't3', 3]]),
  [path(G)]: session([G, P], [[3, 't3', 1], [5, 'x3', 900]], { before: 3 }) }, { truth: 1100 * (6 + 4 + 5), before: 1100 * (10 + 6 + 8) });

// The same with a missing session between them. F1 is missing: it copied t1 from P, then sent own-m, which looks like t2 of P.
const middle = (n, delay) => session([n, F1, P], [[1, 't1', 1], [2, 'own-m', 2], [6, `own-${n}`, delay]]);
const original = session([P], [[1, 't1', 60_000], [2, 't2', 120_000]]);
for (const delay of [0, 900, 2500]) {
  scenario(`a missing middle whose own request looks like one of the original, ${delay} ms`, { [path(P)]: original, [path(F2)]: middle(F2, delay) }, { truth: 1100 * (1 + 2 + 2 + 6), before: 1100 * (3 + 9) });
  // Two forks of the missing one share t1 and own-m. P does not have own-m, so only t1 can be compared with it.
  scenario(`two forks of a missing middle, ${delay} ms`, { [path(P)]: original, [path(F2)]: middle(F2, delay), [path(G)]: middle(G, delay) }, { truth: 1100 * (1 + 2 + 2 + 6 + 6), before: 1100 * (3 + 9 + 9) });
  // P is missing too, and known from a third fork that copied t1 and t2.
  at[7] = '2026-03-05T14:00:00.000Z';
  scenario(`a missing middle and a missing original, ${delay} ms`, { [path(F2)]: middle(F2, delay), [path(7)]: session([7, P], [[1, 't1', 1], [2, 't2', 2], [6, 'own-7', delay]]) }, { truth: 1100 * (1 + 2 + 6 + 2 + 6), before: 1100 * (9 + 9) });
}
at[8] = '2026-03-06T14:00:00.000Z';
scenario('two missing originals, the lower one with a request that looks like one of the upper one', { [path(F2)]: middle(F2, 900), [path(G)]: middle(G, 900),
  [path(7)]: session([7, P], [[1, 't1', 1], [2, 't2', 2], [6, 'own-7', 900]]), [path(8)]: session([8, P], [[1, 't1', 1], [2, 't2', 2], [6, 'own-8', 900]]) },
{ truth: 1100 * (1 + 2 + 4 * 6 + 2 + 2), before: 1100 * 4 * 9, uncertain: true }); // own-m stays counted twice
scenario('two levels missing below an existing original', { [path(P)]: original, [path(G)]: session([G, F2, F1, P], [[1, 't1', 1], [2, 'm1', 2], [2, 'm2', 3], [2, 'x', 0]]) }, { truth: 1100 * (3 + 6), before: 1100 * (3 + 7) });
scenario('a request that ccusage lost in an existing session stays in a copy of it', {
  // F1 exists. It copied t1 from P, and ccusage takes its own request for t2 of P. The copy of it, through the missing F2, is the only one left.
  [path(P)]: original, [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 'own-m', 2]]), [path(G)]: session([G, F2, F1, P], [[1, 't1', 1], [2, 'own-m', 2], [6, 'x', 900]]),
}, { truth: 1100 * (3 + 2 + 6), before: 1100 * (3 + 9), uncertain: true });
scenario('lines that name the owner: only the unmarked copies are corrected', {
  // F1 marked t1 as the usage of P, and ccusage leaves it out there. The other two have not sent anything themselves.
  [path(F1)]: session([F1, P], [[1, 't1', 1], [4, 'x1', 900]], { threads: [P, F1] }), [path(F2)]: session([F2, P], [[1, 't1', 1]], { threads: [P] }), [path(G)]: session([G, P], [[1, 't1', 1]], { threads: [P] }),
}, { truth: 1100 * (1 + 4), before: 1100 * (4 + 1 + 1) });
scenario('lines that name the owner: a request that is left out in the ancestor stays in its copy', {
  [path(F1)]: session([F1, P], [[1, 't1', 1], [4, 'x1', 900]], { threads: [P, F1] }), [path(G)]: session([G, F2, F1, P], [[1, 't1', 1], [4, 'x1', 2], [6, 'x3', 900]]),
}, { truth: 1100 * (4 + 11), before: 1100 * (4 + 11), reruns: false, uncertain: true });
scenario('lines that name the owner: what ccusage leaves out needs no proof', {
  [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 't2', 2]]), [path(F2)]: session([F2, P], [[1, 't1', 1], [2, 't2', 2]]), [path(G)]: session([G, P], [[1, 't1', 1], [2, null, 2], [4, 'x3', 900]], { threads: [undefined, P, G] }),
}, { truth: 1100 * (3 + 4), before: 1100 * (3 + 3 + 1 + 4) });
// A subagent never copies such lines, so ccusage takes the first one for the end of the copy, even without a name.
scenario('lines that name no owner end the copy in a subagent', {
  [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 't2', 2]]), [path(F2)]: session([F2, P], [[1, 't1', 1], [2, 't2', 2]]), [path(G)]: session([G, P], [[1, 't1', 1], [2, 'x3', 900]], { spawned: true, threads: [undefined, null] }),
}, { truth: 1100 * (3 + 2), before: 1100 * (3 + 3 + 3) });
scenario('a missing middle that copied half a turn', { // Both requests of t1 have equal counts, and so has the first one the missing F1 made itself.
  [path(P)]: session([P], [[1, 't1', 60_000], [1, undefined, 61_000]]), ...Object.fromEntries([F2, G].map((n) => [path(n), session([n, F1, P], [[1, 't1', 1], [1, 'own-m', 2], [6, `x${n}`, 900]])])),
}, { truth: 1100 * (2 + 1 + 6 + 6), before: 1100 * (2 + 8 + 8) });
scenario('a request equal to the end of an original that the fork did not copy', {
  [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 't2', 2], [3, 't3', 3]]), [path(F2)]: session([F2, P], [[1, 't1', 1], [2, 't2', 2], [3, 't3', 3]]), [path(G)]: session([G, P], [[3, 'x3', 900]]),
}, { truth: 1100 * (3 + 3 + 3 + 3), before: 1100 * (6 + 6 + 3), uncertain: true }); // t3 stays counted twice
scenario('own requests in the very moment of the fork, equal to the copied one', { [path(F1)]: session([F1, P], [[1, 't1', 1], [1, 'x1', 0]]), [path(F2)]: session([F2, P], [[1, 't1', 1], [1, 'x2', 0]]) }, { truth: 1100 * 3, before: 1100 * 4 });
// 10 and 11 are missing and began in the same millisecond. ccusage takes a request of one for the copy in the other. Without that copy it would lose one.
at[10] = at[11] = '2026-03-01T15:00:00.000Z';
for (const settings of [[], [undefined, F2]]) scenario(`requests that ccusage would merge after a correction are left alone${settings.length ? ', owner named' : ''}`, { [path(P)]: original, [path(F1)]: session([F1, 10, P], [[1, 't1', later(at[10], 1)], [1, 'm10', later(at[10], 1)]]), [path(F2)]: session([F2, 11, P], [[1, 't1', later(at[P], 60_000)], [1, 'm11', later(at[11], 1)]], { settings }) },
  { truth: 1100 * (3 + 1 + 1), before: 1100 * (3 + 1 + 1), reruns: false, uncertain: true });
scenario('copies that ccusage merges by itself do not stop another correction', { // 12 and 13 are missing too
  [path(F1)]: fork1(), [path(F2)]: fork2(), [path(G)]: session([G, 12], [[7, 't7', later(at[P], 1)], [1, 'g', 900]]), [path(7)]: session([7, 12], [[7, 't7', later(at[P], 1)], [1, 's', 900]]) },
{ truth: 16500 + 1100 * (7 + 2), before: 23100 + 1100 * (7 + 2), others: true });
scenario('a copy of a copy that kept its time, without ids', { // ccusage counts t1 of F1 in P, with another time, so G is a second one
  [path(P)]: session([P], [[1, null, 60_000]]), [path(F1)]: session([F1, P], [[1, null, 1]]), [path(G)]: session([G, F2, F1, P], [[1, null, later(at[F1], 1)], [6, null, 900]]),
}, { truth: 1100 * (1 + 7), before: 1100 * (1 + 7), reruns: false, uncertain: true });
const totals = (n) => session([n, P], [[1, 't1', 1], [2, 't2', 2], [3, 't3', 3]], { last: false });
scenario('a damaged request in records with only running totals', { [path(F1)]: totals(F1), [path(F2)]: totals(F2).replace(/^.*"input_tokens":3000.*$/m, (l) => l.slice(0, 90)) }, { truth: 1100 * (1 + 5 + 5), before: 1100 * 12, uncertain: true });
scenario('a damaged original below which a request is still known twice', { [path(P)]: original.replace(/^.*"input_tokens":3000.*$/m, (l) => l.slice(0, 90)), [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 't2', 2]]), [path(G)]: session([G, F2, P], [[1, 't1', 1], [2, 't2', 2]]) },
  { truth: 1100 * (1 + 2 + 2), before: 1100 * (1 + 2 + 3), uncertain: true });
// P and 5 are missing. t1 in G has the time of t1 in F1, so ccusage merges the two until P is rebuilt.
scenario('a correction that separates copies which ccusage had merged', { [path(F1)]: session([F1, P], [[1, 't1', 1]]), [path(F2)]: session([F2, P], [[1, 't1', 1]]), [path(G)]: session([G, 5, F1, P], [[1, 't1', later(at[F1], 1)], [6, 'g', 900]]) },
  { truth: 1100 * (1 + 6), before: 1100 * (2 + 6) });
scenario('copies with the old time that ccusage merges in two families need no correction', Object.fromEntries([[F1, P], [F2, P], [G, 5, F1, P]].map((l) => [path(l[0]), session(l, [[1, 't1', later(at[P], 1)], [l[0], `own-${l[0]}`, 900]])])),
  { truth: 1100 * (1 + F1 + F2 + G) });
scenario('an original whose clock went back', { [path(P)]: session([P], [[1, 't1', 1], [2, 't2', 60_000]]), [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 't2', 3], [3, 't3', 1]]), [path(G)]: session([G, F2, F1, P], [[1, 't1', 1], [2, 't2', 2], [3, 't3', 3], [6, 'g', 900]]) },
  { truth: 1100 * (1 + 2 + 3 + 6), before: 1100 * (6 + 6 + 6) });
// P, 5, and 6 are missing. The own request of 7 leaves nothing of 5 to rebuild, so 6 is compared with P. ccusage still says that 5 is missing.
scenario('a missing session between two that are rebuilt cannot be', { [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 'a', 900]]), [path(F2)]: session([F2, 6, 5, P], [[1, 't1', 1], [3, 'c', 900]]), [path(G)]: session([G, 6, 5, P], [[1, 't1', 1], [4, 'd', 900]]), [path(7)]: session([7, 5, P], [[1, 'b', 900]]) },
  { truth: 1100 * (1 + 2 + 1 + 3 + 4), before: 1100 * (3 + 2 + 1 + 3 + 4), others: true });
scenario('sessions that name each other as their original', { [path(F1)]: session([F1, P], [[1, 't1', 1], [2, 'a', 900]]), [path(F2)]: session([F2, P, F1], [[1, 't1', 1], [3, 'b', 900]]) },
  { truth: 1100 * (1 + 2 + 3), before: 1100 * (3 + 4), uncertain: true });

test('the corrected day, model, and price are exact', () => withHome({ [path(F1)]: fork1({ own: 'gpt-5-codex' }), [path(F2)]: fork2() }, async (env) => {
  const { result } = await repairForks(env, engine());
  // a, b, c are dated by the oldest copy, made on 2 March when F1 was created. Their own day was lost with the original.
  assert.deepEqual(days(result), { '2026-03-02': 6600 + 4400, '2026-03-03': 5500 });
  // gpt-5 and gpt-5-codex both cost 1.25 input, 0.125 cached, 10 output per million. Uncached 1000+1500+2000+2000+2500, cached 0+500+1000+2000+2500, output 100+200+300+400+500.
  assert.equal(cost(result), Math.round(9000 * 1.25 + 6000 * 0.125 + 1500 * 10));
  // 11:00 UTC on 2 March is still 2 March in New York and already 3 March, 01:00, in Kiritimati (UTC+14).
  assert.deepEqual(days((await repairForks(env, engine('Pacific/Kiritimati'))).result), { '2026-03-03': 11000, '2026-03-04': 5500 });
}));

test('the speed setting still sets the price of rebuilt requests', () => withHome({ [path(F1)]: fork1(), [path(F2)]: fork2(), '.codex/config.toml': 'model = "x"\nservice_tier = "flex" # half price\n[mcp.env]\nTOKEN = "SECRET"\n' }, async (env) => {
  const fixed = await repairForks(env, engine()), single = await engine()(env);
  // The same three requests are removed from two equally priced copies: 4500 uncached, 1500 cached, 600 output.
  const copy = 4500 * 1.25 + 1500 * 0.125 + 600 * 10;
  const factor = cost(single) / (copy * 2 + (2000 + 2500) * 1.25 + 4500 * 0.125 + 900 * 10);
  assert.ok(factor < 1, 'the setting applies');
  assert.ok(Math.abs(cost(single) - cost(fixed.result) - copy * factor) <= 2);
}));

test('CODEX_HOME lists are respected, and the temporary record holds counts only', () => withHome({
  [path(F1).replace('.codex', 'one')]: fork1(), [path(F2).replace('.codex', 'two')]: fork2(), [path(P)]: parent, // the default folder must not be read
}, async (env, home) => {
  const before = readdirSync(home, { recursive: true }).sort(), bytes = readFileSync(join(home, path(F1).replace('.codex', 'one')), 'utf8');
  let extra;
  const { result } = await repairForks({ ...env, CODEX_HOME: `~/one, ${join(home, 'two')}` }, (next) => {
    extra = next.CODEX_HOME.split(',').at(-1);
    const written = readdirSync(extra, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), 'utf8')).join('');
    assert.match(written, /"input_tokens":3000/);
    assert.doesNotMatch(written, /SECRET|secret/);
    return engine()(next);
  });
  assert.equal(total(result), 16500);
  assert.equal(existsSync(extra), false, 'removed afterwards');
  assert.deepEqual(readdirSync(home, { recursive: true }).sort(), before);
  assert.equal(readFileSync(join(home, path(F1).replace('.codex', 'one')), 'utf8'), bytes);
}));

test('a failed second run keeps the first report and reveals nothing', () => withHome({ [path(F1)]: fork1(), [path(F2)]: fork2() }, async (env) => {
  assert.deepEqual(await repairForks(env, () => Promise.reject(new Error('C:\\Users\\private'))), { uncertain: true });
}));

// The same cases through the whole app.
const contents = (home) => readdirSync(home, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).sort().map((f) => [f, readFileSync(f, 'base64')]);
/** Also checks that the user's files are unchanged and that every temporary folder is gone. */
const inApp = (files, use) => withHome(files, async (env, home) => {
  const names = ['TEMP', 'TMP', 'TMPDIR'], saved = names.map((n) => process.env[n]), temp = mkdtempSync(join(tmpdir(), 'usage-fork-temp-')), before = contents(home);
  try {
    for (const n of names) process.env[n] = temp;
    await use({ ...env, TEMP: temp, TMP: temp, TMPDIR: temp, USAGEWELL_DATA_HOME: home });
    assert.deepEqual(readdirSync(temp), [], 'no temporary folder is left');
    assert.deepEqual(contents(home), before, 'user files are unchanged');
  } finally {
    names.forEach((n, i) => { if (saved[i] === undefined) delete process.env[n]; else process.env[n] = saved[i]; });
    rmSync(temp, { recursive: true, force: true });
  }
});
const script = (file, args, env) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL(`../${file}`, import.meta.url)), ...args], { env });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.on('error', reject).on('close', (code) => resolve({ code, out }));
});
const sum = (snap) => snap.rows.reduce((n, r) => n + r.total, 0), UNSURE = /^Codex: some forked sessions .* may be too high$/;

for (const [name, files, truth] of [
  ['two forks of a missing original', { [path(F1)]: fork1(), [path(F2)]: fork2() }, 6600 + 4400 + 5500],
  ['forks made at different points', { [path(F1)]: fork1(), [path(F2)]: log([F2, P], ['a', 'b'], ['e']) }, 6600 + 4400 + 5500],
  ['a missing session in the middle', { [path(P)]: parent, [path(G)]: log([G, F1, P], [...abc, 'd'], ['f']) }, 6600 + 4400 + 6600],
  ['one fork, which was always right and no longer warns', { [path(F1)]: fork1() }, 6600 + 4400],
]) test(`app: ${name}`, () => inApp(files, async (env) => {
  const snap = await collectSnapshot({ env, timezone: 'UTC' });
  assert.equal(sum(snap), truth);
  assert.deepEqual(snap.warnings, []);
  assert.ok(snap.rows.every((r) => r.model === 'gpt-5' && r.costStatus === 'priced'));
}));

for (const delay of [900, 2500]) test(`app: equal requests in two forks of a deleted session, ${delay} ms`, () => inApp({
  [path(F1)]: equal(F1, delay), [path(F2)]: equal(F2, delay + 100) }, async (env) => {
  const snap = await collectSnapshot({ env, timezone: 'UTC' }), raw = await script('scripts/verify-raw.js', [], env);
  assert.equal(sum(snap), 9900);
  assert.deepEqual(snap.warnings, []);
  assert.match(raw.out, /^PASS/m);
}));

test('app: an unproven copy stays counted, with a warning', () => inApp({ [path(F1)]: fork1({ step: 1500 }), [path(F2)]: fork2({ step: 1500 }) }, async (env) => {
  const snap = await collectSnapshot({ env, timezone: 'UTC' });
  assert.equal(sum(snap), 16500 + 6600);
  assert.equal(snap.warnings.length, 1);
  assert.match(snap.warnings[0], UNSURE);
  assert.equal(snap.sources.find((s) => s.id === 'codex').status, 'active');
}));

test('app: when the second run fails, the first report stays, with a warning', () => inApp({ [path(F1)]: fork1(), [path(F2)]: fork2() }, async (env) => {
  let failed = 0;
  const run = (args, o) => (o.env.CODEX_HOME ? (failed++, Promise.reject(new Error('C:\\Users\\private'))) : runCcusage(args, o));
  const snap = await collectSnapshot({ env, timezone: 'UTC', providers: [{ ...ccusageProvider, collect: (o) => ccusageProvider.collect({ ...o, run }) }] });
  assert.ok(failed > 0);
  assert.equal(sum(snap), 16500 + 6600);
  assert.equal(snap.warnings.length, 1);
  assert.match(snap.warnings[0], UNSURE);
}));

test('CLI JSON and the independent raw count agree', () => inApp({ [path(F1)]: fork1(), [path(F2)]: fork2() }, async (env) => {
  const [cli, raw] = await Promise.all([script('src/cli/main.js', ['summary', '--json', '--since', '2026-03-01', '--until', '2026-03-31'], env), script('scripts/verify-raw.js', [], env)]);
  assert.equal(cli.code, 0);
  assert.match(cli.out, /"total": ?16500\b/);
  assert.equal(raw.code, 0, raw.out);
  assert.match(raw.out, /^PASS/m);
}));

test('the raw count fails on a difference and when there is nothing to compare', async () => {
  // It recognizes the slow copy, and the one without ids, that the app leaves counted twice.
  for (const [files, reason] of [[{ [path(F1)]: fork1({ step: 1500 }), [path(F2)]: fork2({ step: 1500 }) }, /^FAIL: \d of 8 totals differ/m], [{ [path(F1)]: fork1(), [path(F2)]: fork2({ turns: false }) }, /^FAIL: \d of 8 totals differ/m], [{ 'empty.txt': '' }, /^FAIL: no /m]]) {
    await inApp(files, async (env) => {
      const { code, out } = await script('scripts/verify-raw.js', [], env);
      assert.equal(code, 1);
      assert.match(out, reason);
    });
  }
});

// Rules that had no test before the independent review.
const firstLine = (body, change) => { const [head, ...rest] = body.split('\n'), r = JSON.parse(head); change(r); return [JSON.stringify(r), ...rest].join('\n'); };

test('a fork without a valid time and without ids proves nothing', () => withHome({ [path(F1)]: firstLine(fork1({ turns: false }), (r) => { r.timestamp = 'x'; }), [path(F2)]: fork2({ turns: false }), [path(G)]: log([G, P], abc, ['f'], { turns: false }) }, async (env) => {
  await notRebuilt(env);
}));

scenario('ids still prove a copy in a fork without a valid time', { [path(F1)]: firstLine(fork1(), (r) => { r.timestamp = 'x'; }), [path(F2)]: fork2() }, { truth: 16500, before: 23100 });

test('another file of the same session is not a fork, as in ccusage', () => withHome({
  [`.codex/sessions/2026/03/02/rollout-2026-03-02T10-00-00-${id(F1)}_${id(9)}.jsonl`]: fork1(), [path(F2)]: fork2(),
}, async (env) => {
  let runs = 0;
  assert.deepEqual(await repairForks(env, () => { runs++; }), { uncertain: false });
  assert.equal(runs, 0);
}));

at[5] = '2026-03-01T12:00:00.000Z'; at[6] = '2026-03-01T13:00:00.000Z';
// P, 5 and 6 are missing. F1 is a fork of 5 and F2 of 6, and both 5 and 6 were forks of P.
scenario('two missing sessions with a missing ancestor in common', { [path(F1)]: log([F1, 5, P], abc, ['d']), [path(F2)]: log([F2, 6, P], abc, ['e']) }, { truth: 16500, before: 23100 });

test('a folder name with a comma is reported, because ccusage would split it', () => withHome({ [path(F1)]: fork1(), [path(F2)]: fork2() }, async (env, home) => {
  const user = join(home, 'a,b');
  mkdirSync(user); cpSync(join(home, '.codex'), join(user, '.codex'), { recursive: true });
  await notRebuilt({ ...env, HOME: user, USERPROFILE: user });
}));

test('requests that a newer version marks as copied are left to ccusage, and nothing is rebuilt', () => withHome({
  // Each fork's own request carries its own id. ccusage then leaves the marked copy out, like any deleted record.
  ...Object.fromEntries([[F1, 'd'], [F2, 'e']].map(([n, k]) => [path(n), log([n, P], [...abc, k], [], { threads: true }).split('\n').map((l) => (l.includes(`resp_${k}`) ? l.replace(id(P), id(n)) : l)).join('\n')])),
}, async (env) => {
  assert.equal(total(await engine()(env)), 4400 + 5500);
  let runs = 0;
  assert.deepEqual(await repairForks(env, () => { runs++; }), { uncertain: false });
  assert.equal(runs, 0);
}));

test('the speed setting of the chosen profile is used', () => withHome({ [path(F1)]: fork1(), [path(F2)]: fork2(), '.codex/config.toml': 'profile = "quick"\nservice_tier = "flex"\n[profiles.quick]\nservice_tier = "priority"\n' }, async (env) => {
  let written;
  await repairForks(env, (next) => { written = readFileSync(join(next.CODEX_HOME.split(',').at(-1), 'config.toml'), 'utf8'); });
  assert.equal(written, 'service_tier = "priority"\n');
}));

test('a request with the counts of an ancestor\'s request is not lost, with old times or with turn ids', async () => {
  // P holds a, b, c. The missing F1 copied a, then sent its own request with the counts of b (2200) an hour after it began. G copied both, then sent f.
  const own = { ts: later(at[F1], 3_600_000), k: 'b' };
  const file = (keep, turns) => {
    const metas = [[G, F1], [F1, P], [P]].map(([n, from]) => row(at[G], 'session_meta', { id: id(n), timestamp: at[n], ...(from ? { forked_from_id: id(from) } : {}) }));
    let sum = u(0, 0, 0);
    return [...metas, ...[[T.a[0], 'a', 'turn-a'], [own.ts, own.k, 'turn-own'], [T.f[0], 'f', 'turn-f']].flatMap(([ts, k, turn]) => {
      const when = k === 'f' || keep ? ts : at[G];
      sum = plus(sum, T[k][1]);
      return [row(when, 'turn_context', { model: 'gpt-5', ...(turns ? { turn_id: turn } : {}) }), row(when, 'event_msg', { type: 'token_count', info: { last_token_usage: T[k][1], total_token_usage: sum } })];
    })].map((o) => JSON.stringify(o)).join('\n') + '\n';
  };
  const truth = 6600 + 2200 + 6600;
  await withHome({ [path(P)]: parent, [path(G)]: file(true, false) }, async (env) => { assert.equal(total(await engine()(env)), truth); await notRebuilt(env); });
  // Newer versions also write whose request it was into the original.
  const owned = parent.split('\n').filter(Boolean).flatMap((l) => (l.includes('"token_count"') ? [JSON.stringify(row(JSON.parse(l).timestamp, 'token_usage_record', { thread_id: id(P), response_id: `r${JSON.parse(l).timestamp}`, usage: JSON.parse(l).payload.info.last_token_usage })), l] : [l])).join('\n') + '\n';
  await withHome({ [path(P)]: owned, [path(G)]: file(true, false) }, async (env) => { assert.equal(total(await engine()(env)), truth); await notRebuilt(env); });
  const exact = (files, before, expected) => withHome(files, async (env) => {
    const { result, uncertain } = await repairForks(env, engine());
    assert.equal(total(await engine()(env)), before);
    assert.equal(total(result), expected);
    assert.equal(uncertain, false);
  });
  // P is missing too, and known only from F2, which copied a and b after F1 began. Truth: a, b, own, e, f.
  await exact({ [path(F2)]: log([F2, P], ['a', 'b'], ['e']), [path(G)]: file(false, true) }, 1100 + 2200 + 2200 + 5500 + 6600 + 1100, 1100 + 2200 + 2200 + 5500 + 6600);
  await exact({ [path(P)]: parent, [path(G)]: file(false, true) }, truth + 1100, truth);
  // A family that is left as it is does not stop another: two forks of the missing 7 share c, and each adds d or e.
  at[7] = at[P]; at[8] = at[F1]; at[9] = at[F2];
  await withHome({ [path(P)]: parent, [path(G)]: file(true, false), [path(8)]: log([8, 7], ['c'], ['d']), [path(9)]: log([9, 7], ['c'], ['e']) }, async (env) => {
    const { result, uncertain } = await repairForks(env, engine());
    assert.equal(total(await engine()(env)), truth + 2 * 3300 + 4400 + 5500);
    assert.equal(total(result), truth + 3300 + 4400 + 5500);
    assert.equal(uncertain, true);
  });
});
for (const [stamp, turns] of [['fork', true], ['old', false], ['old', true]]) test(`a missing session between two others, copies with the ${stamp} time${turns ? ' and turn ids' : ''}`, () => withHome({
  [path(P)]: log([P], [], abc, { turns }), [path(G)]: log([G, F1, P], [...abc, 'd'], ['f'], { stamp, turns }) }, async (env) => {
  const first = await engine()(env), { result, uncertain } = await repairForks(env, engine());
  assert.equal(total(result ?? first), 6600 + 4400 + 6600);
  assert.equal(uncertain, false);
}));

// The app must know what ccusage would remove. Here the real program decides, on an original that still exists.
/** Numbers from a seed, so a failure can be repeated. */
const random = (seed) => { let s = Math.imul(seed, 2654435761); return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
test('the comparison made here is the one ccusage makes', async () => {
  const rnd = random(7), draw = (max) => Array.from({ length: Math.floor(rnd() * (max + 1)) }, () => 1 + Math.floor(rnd() * 2));
  const cases = [[[1, 2, 3], [2, 3, 4]], [[1, 2, 1, 2], [1, 2, 1, 2, 1]], [[1, 1, 1], [1, 1]], [[1, 2, 3], [1, 3]], [[1, 2, 1], [1, 3]], [[2, 1, 1, 2, 1], [1, 2, 1, 1]], ...Array.from({ length: 34 }, () => [draw(6), draw(6)])];
  await all(cases, async ([old, fork], n) => {
    const hidden = n % 3; // so many requests of the original are newer than the fork, and ccusage ignores them
    const files = { [path(P)]: session([P], old.map((size, i) => [size, `t${i}`, i < old.length - hidden ? i * 1000 : later(at[F1], 1000 + i)])), [path(F1)]: session([F1, P], fork.map((size, i) => [size, `f${i}`, i * 7])) };
    const raw = (list) => list.map((size) => ({ raw: String(size) })), { count } = removed(raw(fork), raw(old.slice(0, Math.max(0, old.length - hidden))));
    await withHome(files, async (env) => assert.equal(total(await engine()(env)), 1100 * [...old, ...fork.slice(count)].reduce((a, b) => a + b, 0), `${old} | ${fork} | ${hidden}`));
  });
});

// Random families of forked sessions. Every request has a number of its own, so the truth never depends on counts, times, or ids.
const SIZES = [[1000, 0, 100], [2000, 500, 200], [3000, 1000, 300]];
function tree(seed, together = false) {
  const rnd = random(seed);
  const pick = (list) => list[Math.floor(rnd() * list.length)], chance = (p) => rnd() < p;
  const sessions = [], sizes = chance(0.3) ? SIZES.slice(0, 1) : SIZES, marks = chance(0.35), odd = chance(0.5), distinct = chance(0.25);
  let request = 0, turns = 0;
  const count = 4 + Math.floor(rnd() * 5);
  for (let n = 0; n < count; n++) {
    const at = n > 1 && together && chance(0.5) ? sessions[n - 1].at : Date.UTC(2026, 2, 1 + 2 * n, 10, 0, 0);
    const older = sessions.filter((p) => p.at < at), parent = n ? older[chance(0.5) ? 0 : Math.floor(rnd() * older.length)] : null;
    const x = { n, parent, at, deleted: chance(n ? 0.35 : 0.7), lines: [], records: marks && chance(0.8) };
    const start = new Date(x.at).toISOString();
    x.spawned = Boolean(parent) && chance(0.25);
    const from = parent && (x.spawned ? { source: { subagent: { thread_spawn: { parent_thread_id: id(parent.n) } } } } : { forked_from_id: id(parent.n) });
    x.meta = { id: id(n), timestamp: start, ...from };
    const metas = [{ type: 'session_meta', payload: x.meta }];
    for (let p = parent; p; p = p.parent) metas.push({ type: 'session_meta', payload: p.meta });
    // The copy: everything in the original up to some request.
    const all = parent ? parent.history : [], copied = all.slice(0, chance(0.6) ? all.length : Math.floor(rnd() * (all.length + 1)));
    const old = chance(0.25), step = odd ? pick([0, 1, 40, 1500]) : 1;
    // Known exception: a subagent whose copy both took over a second and lacks the first lines of its originals.
    if (odd && step < 1000 && chance(0.15)) metas.length = 1;
    x.history = copied.map((c, i) => ({ ...c, ts: old ? c.ts : x.at + (i + 1) * step, owner: x.spawned ? null : c.owner }));
    let ts = x.at, turn = null, total = copied.at(-1)?.total ?? [0, 0, 0];
    for (let k = Math.floor(rnd() * 5); k > 0; k--) {
      const pause = x.history.length === copied.length ? pick([0, 1, 50, 129, 900, 1000, 1001, 2500, 300000]) : pick([1, 7, 1000, 60000]);
      ts += pause;
      if (!turn || chance(0.7)) turn = `t${++turns}`;
      const size = distinct ? [1000 + request * 10, 0, 100] : pick(sizes);
      total = total.map((v, i) => v + size[i]);
      // Without the start of its turn, a request that follows the copy within a second looks like a part of it. Known exception.
      x.history.push({ quiet: odd && pause > 1000 && ts > x.at + copied.length * step + 1000 && chance(0.2), request: ++request, turn, size, total, ts, owner: x.records ? id(n) : null });
    }
    x.noIds = odd && chance(0.2);
    x.lines = metas.map((m) => ({ timestamp: start, ...m }));
    let last;
    for (const h of x.history) {
      const at = new Date(h.ts).toISOString();
      if (!h.quiet && (h.turn !== last || h === x.history[copied.length])) x.lines.push({ timestamp: at, type: 'turn_context', payload: { model: 'gpt-5', ...(x.noIds ? {} : { turn_id: h.turn }) } });
      last = h.turn;
      if (h.owner) x.lines.push({ timestamp: at, type: 'token_usage_record', payload: { thread_id: h.owner, response_id: `resp_${h.request}`, usage: u(...h.size) } });
      x.lines.push({ timestamp: at, type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: u(...h.size), total_token_usage: u(...h.total) } }, h });
    }
    x.lines = x.lines.map(({ h, ...line }) => ({ h, text: JSON.stringify(line) }));
    if (odd && chance(0.15)) { const cut = x.lines[1 + Math.floor(rnd() * (x.lines.length - 1))]; if (cut) { cut.text = cut.text.slice(0, 70); cut.h = null; } }
    x.seen = x.lines.filter((l) => l.h).map((l) => l.h);
    sessions.push(x);
  }
  if (sessions.every((x) => x.deleted)) sessions.at(-1).deleted = false;
  const left = sessions.filter((x) => !x.deleted);
  const files = Object.fromEntries(left.map((x) => [`.codex/sessions/rollout-2026-03-01T10-00-00-${id(x.n)}.jsonl`, x.lines.map((l) => l.text).join('\n') + '\n']));
  return { files, ...expected(left), odd, distinct };
}
/** The truth, and what ccusage 20.1.7 counts without help, following its rules in replay_filter.rs and dedupe.rs. */
function expected(left) {
  const size = (h) => h.size[0] + h.size[2], sum = (list) => list.reduce((a, h) => a + size(h), 0), raw = (h) => String(h.size);
  const unique = new Map(left.flatMap((x) => x.seen).map((h) => [h.request, h]));
  const events = [];
  for (const x of left) {
    const parent = left.find((p) => p === x.parent);
    let list = x.seen;
    if (x.parent) {
      const me = id(x.n), before = [];
      let own = -1, foreign = -1;
      for (const { h, text } of x.lines) {
        if (h) { before.push(h); continue; }
        if (!text.endsWith('}') || !text.includes('"token_usage_record"')) continue;
        const mine = text.includes(`"thread_id":"${me}"`);
        if (mine) { own = before.length; break; }
        if (foreign < 0) foreign = before.length;
      }
      const window = own < 0 ? list : list.slice(0, own);
      const until = parent ? parent.seen.findIndex((h) => h.ts > x.at) : 0, base = parent ? (until < 0 ? parent.seen : parent.seen.slice(0, until)) : [];
      let drop = 0;
      for (let k = 1; k <= Math.min(window.length, base.length); k++) {
        const head = window.slice(0, k).map(raw).join('|');
        if (head === base.slice(0, k).map(raw).join('|') || head === base.slice(-k).map(raw).join('|')) drop = k;
      }
      list = list.filter((h, i) => i >= drop && !(own >= 0 && foreign >= 0 && i >= foreign && i < own));
    }
    const nth = new Map();
    list.forEach((h) => {
      const i = x.seen.indexOf(h), at = x.lines.findIndex((l) => l.h === h), previous = x.lines[at - 1]?.text ?? '';
      const id = previous.endsWith('}') && previous.includes('token_usage_record') ? h.request : null, key = `${h.ts}|${raw(h)}`, k = id ? 0 : nth.get(key) ?? 0;
      if (!id) nth.set(key, k + 1);
      events.push({ h, x, id, key, k, i });
    });
  }
  // Equal requests with equal times are one, unless one session descends from the other.
  const counted = [], groups = Map.groupBy(events, (e) => e.key);
  for (const group of groups.values()) {
    const has = new Set(group.map((e) => e.x)), depth = (x) => { let d = 0; for (let p = x.parent, at = x; p && left.includes(at); at = p, p = p.parent) if (has.has(p)) d++; return d; };
    const levels = Map.groupBy(group, (e) => depth(e.x)), named = new Map();
    for (const e of group) if (e.id && !named.has(e.id)) named.set(e.id, e);
    for (const [level, at] of levels) {
      const ids = [...named.values()].filter((e) => depth(e.x) === level).length, plain = new Map(at.filter((e) => !e.id).map((e) => [e.k, e]).reverse());
      const most = Math.max(...Map.groupBy(at, (e) => e.x).values().map((l) => l.length)), copies = Math.min(ids, Math.max(0, plain.size - Math.max(0, most - ids)));
      counted.push(...[...plain].filter(([k]) => k >= copies).map(([, e]) => e));
    }
    counted.push(...named.values());
  }
  // Counted twice although every session between the two still exists. ccusage does that to damaged records, without a word.
  const top = (x) => { while (left.includes(x.parent)) x = x.parent; return x; };
  const stuck = [...Map.groupBy(counted, (e) => `${e.h.request}|${top(e.x).n}`).values()].flatMap((l) => l.slice(1).map((e) => e.h));
  const known = new Set(counted.map((e) => e.h.request));
  return { truth: sum([...unique.values()]), stuck: sum(stuck), engine: sum(counted.map((e) => e.h)), lost: sum([...unique.values()].filter((h) => !known.has(h.request))) };
}

/** In every family: never less than the truth, never more than without the correction, and never too much without a warning. Two exceptions belong to ccusage alone (`lost` and `stuck`). */
async function checkTree(seed, together) {
  const t = tree(seed, together);
  await withHome(t.files, async (env) => {
    const first = await engine()(env), before = total(first), name = `family ${seed}${together ? ' together' : ''}`;
    assert.equal(before, t.engine, `${name}: ccusage alone`);
    const fixed = first.warnings.some((w) => /forked session/.test(w)) ? await repairForks(env, engine()) : { uncertain: false }, after = fixed.result ? total(fixed.result) : before;
    assert.ok(after >= t.truth - t.lost, `${name}: ${after} is less than ${t.truth - t.lost}`);
    assert.ok(after <= before, `${name}: ${after} is more than ${before}`);
    if (!fixed.uncertain) assert.ok(after <= t.truth - (together ? 0 : t.lost) + t.stuck, `${name}: ${after} is more than ${t.truth - t.lost + t.stuck}, without a warning`);
    if (t.distinct && !t.odd) assert.equal(fixed.uncertain, false, `${name}: an ordinary family needs no warning`);
  });
}
// Many more: FORK_TREES=100-600 node --test --test-name-pattern="random families" test/codex-forks.test.js
const [from, to] = (process.env.FORK_TREES ?? '0-100').split('-').map(Number);
for (const together of [false, true]) test(`random families of forks${together ? ', some started at the same moment' : ''}`, () => all(Array.from({ length: Math.ceil((to - from) / (together ? 4 : 1)) }, (_, i) => from + i), (seed) => checkTree(seed, together)));
