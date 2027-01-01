// Codex copies a session's history into every fork of it. ccusage recognizes the copy by comparing it with the
// original record. When the original was deleted it cannot, and two forks of that session count the copy twice.
//
// This module rebuilds the missing original from the copies and lets ccusage compare again, so days, models, and prices
// are still ccusage's own. The rebuilt record is a temporary file with ids, times, model names, and token counts only.
// The user's records are only read.
//
// ccusage compares token counts and nothing else, so a rebuilt record can also remove a request that only looks like a
// copy. Before one is used, the same comparison is made here, and every request it would remove must be proven to be the
// same request (see `same`). What is not proven stays counted, with a warning if it may be there twice.
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pipeline } from 'node:stream';
import { createZstdDecompress } from 'node:zlib';

// Codex writes a copy in one go when it creates the fork. The longest pause we saw between two lines was 96 ms.
const PAUSE_MS = 1000;
const RELEVANT = /"(?:session_meta|turn_context|token_count|thread_settings_applied|token_usage_record)"/;

async function* lines(file) {
  const raw = createReadStream(file, { highWaterMark: 1 << 18 });
  let rest = [];
  for await (const chunk of file.endsWith('.zst') ? pipeline(raw, createZstdDecompress(), () => {}) : raw) {
    let start = 0;
    for (let end; (end = chunk.indexOf(10, start)) !== -1; start = end + 1) {
      yield Buffer.concat([...rest, chunk.subarray(start, end)]).toString();
      rest = [];
    }
    rest.push(chunk.subarray(start));
  }
  yield Buffer.concat(rest).toString();
}

const parse = (line) => { try { return JSON.parse(line); } catch { return null; } };
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const time = (v) => (typeof v === 'number' ? (v > 1e10 ? v : v * 1000) : Date.parse(v));
const modelOf = (o) => text(o?.model) ?? text(o?.model_name) ?? text(o?.metadata?.model);
const spawnedBy = (p) => text(p.source?.subagent?.thread_spawn?.parent_thread_id);

// The names ccusage reads for input, cache read, cache write, output, reasoning, and total. The first one present counts.
const COUNTERS = [['input_tokens', 'prompt_tokens', 'input'], ['cached_input_tokens', 'cache_read_input_tokens', 'cached_tokens'],
  ['cache_write_input_tokens', 'cache_creation_input_tokens'], ['output_tokens', 'completion_tokens', 'output'],
  ['reasoning_output_tokens', 'reasoning_tokens'], ['total_tokens']];
const split = ([input, read, write, ...rest]) => [input, Math.min(read, input), Math.min(write, input - Math.min(read, input)), ...rest];
/** Token counters as ccusage reads them: null when missing, undefined when damaged. */
function counters(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  if (COUNTERS.flat().some((k) => usage[k] != null && !(Number.isSafeInteger(usage[k]) && usage[k] >= 0))) return undefined;
  const c = split(COUNTERS.map((names) => names.map((k) => usage[k]).find((n) => n != null) ?? 0));
  return [...c.slice(0, 5), c[5] || c[0] + c[3]];
}

/** The first line says which session a file holds and which session it was forked from. */
async function readHead({ home, file }) {
  const head = { home, file, id: null, parent: null };
  let blank = false;
  try {
    for await (const line of lines(file)) {
      if (!line.trim()) { blank = true; continue; }
      const r = blank ? null : parse(line), p = r?.payload;
      if (r?.type !== 'session_meta' || !p) return { ...head, broken: true, unreadable: !r };
      const [, thread, rollout] = /^rollout-[\dT-]{20}([\da-f-]{36})_([\da-f-]{36})\.jsonl/i.exec(basename(file)) ?? [];
      const continued = thread && thread !== rollout && p.id === thread; // another file of the same session, not a fork
      return { ...head, id: text(p.id), at: time(r.timestamp), spawned: Boolean(spawnedBy(p)),
        parent: p.history_base || continued ? null : text(p.forked_from_id) ?? spawnedBy(p) };
    }
    return head; // empty, so nothing is counted
  } catch { return { ...head, broken: true, unreadable: true }; }
}

/**
 * Adds the requests of a session, as ccusage counts them, and two limits. ccusage compares the first `window` requests
 * with the original. Of those it counts the first `open` when they match nothing. It never counts the others, because
 * lines of newer Codex versions name another session as their owner.
 */
async function readRequests(head) {
  const { id, at, spawned, file } = head, events = [], origins = new Map(); // origins: session -> the one it was forked from
  let model = null, tier = null, turn = null, previous = null, foreign = -1, own = -1, closed = false, first = true, clock = at, late = false;
  for await (const line of lines(file)) {
    if (first) { first = false; continue; }
    if (!RELEVANT.test(line) && (!line.trim() || line.trimEnd().endsWith('}'))) continue;
    const r = parse(line), p = r?.payload, kind = r?.type === 'event_msg' ? p?.type : r?.type;
    if (!r) { turn = null; head.damaged = true; } // it may have been the start of another turn
    if (!p || typeof p !== 'object') continue;
    const ts = time(r.timestamp);
    if (ts > clock + PAUSE_MS) late = true;
    if (ts > clock) clock = ts;
    if (kind === 'session_meta') {
      if (text(p.id) && !origins.has(p.id)) origins.set(p.id, text(p.forked_from_id) ?? spawnedBy(p));
    } else if (kind === 'turn_context') {
      model = modelOf(p) ?? model;
      turn = text(p.turn_id);
    } else if (kind === 'token_usage_record' || kind === 'thread_settings_applied') {
      const thread = text(p.thread_id), usage = kind === 'token_usage_record';
      tier = text(p.thread_settings?.service_tier) ?? tier;
      if (closed) continue;
      if (thread && thread === id) {
        if (own < 0) own = events.length;
        closed = usage;
      } else if (usage && !thread && spawned) {
        closed = true;
        if (own < 0) { own = events.length; foreign = -1; }
      } else if (thread && id && own < 0 && foreign < 0) foreign = events.length;
    } else if (kind === 'token_count' && p.info) {
      const last = counters(p.info.last_token_usage), sum = counters(p.info.total_token_usage), before = previous;
      previous = sum ?? previous;
      if (last === undefined || sum === undefined) continue;
      const counts = last && String(sum ?? '') !== String(before ?? 'none') ? last : sum && split(sum.map((n, i) => Math.max(0, n - (before?.[i] ?? 0))));
      if (!counts || Number.isNaN(ts) || counts.slice(0, 5).every((n) => n === 0)) continue; // also a repeated snapshot
      model = modelOf(p) ?? modelOf(p.info) ?? model;
      const raw = String(counts), total = String(sum ?? '');
      events.push({ ts, model, tier, turn, counts, raw, total, key: `${turn}|${raw}|${total}`, late });
    }
  }
  const window = own < 0 ? events.length : own;
  return Object.assign(head, { events, origins, window, open: own < 0 || foreign < 0 ? window : foreign });
}

/**
 * Are these requests with equal counts the same one? true or false when proven, null when nothing tells.
 * A copy keeps its turn id, and every turn has a new one. Codex 0.165 to 0.180 kept the ids in all copies we checked.
 * A request can lack the line that starts its turn, so the same id proves nothing about one written after the copy.
 */
const same = (a, b) => (!a.turn || !b.turn ? null : a.turn !== b.turn ? false : a.late || b.late ? null : true);

/** The part of an original that ccusage compares with a fork made at that time. */
const visible = (original, at) => { const later = original.findIndex((e) => e.ts > at); return later < 0 ? original : original.slice(0, later); };

/** How many leading requests of a fork ccusage removes, and where they are in the original: at its start or its end. See replay_filter.rs. */
export function removed(fork, original) {
  const match = (shift) => { let n = 0; while (n < fork.length && shift + n < original.length && fork[n].raw === original[shift + n].raw) n++; return n; };
  let count = match(0), shift = 0;
  for (let s = Math.max(1, original.length - fork.length); s < original.length - count; s++) if (match(s) === original.length - s) { count = original.length - s; shift = s; }
  return { count, shift };
}

/** Index of the first request that ccusage would remove from a fork without proof, or -1. */
function unproven(fork, original, limit = fork.length) {
  const { count, shift } = removed(fork, original), is = (i) => same(fork[i], original[shift + i]);
  let proven = count; // A copy has no gaps, so whatever comes before a proven request is proven too.
  while (proven && !is(proven - 1)) proven--;
  for (let i = 0; i < Math.min(count, limit); i++) if (i >= proven || is(i) === false || original[shift + i].lost) return i;
  return -1;
}

async function codexHomes(env) {
  const user = env.HOME || env.USERPROFILE || homedir(); // the order ccusage uses
  const listed = (env.CODEX_HOME ?? '').split(',').map((p) => p.trim()).filter(Boolean).map((p) => p.replace(/^~(?=$|[\\/])/, () => user));
  const isDir = (p) => stat(p).then((s) => s.isDirectory(), () => false);
  const homes = [];
  for (const path of listed.length ? listed : [join(user, '.codex')]) {
    if (!await isDir(path)) continue;
    const parts = [];
    for (const d of ['sessions', 'archived_sessions']) if (await isDir(join(path, d))) parts.push(join(path, d));
    homes.push({ path, dirs: parts.length ? parts : [path] });
  }
  return homes;
}

async function rollouts(homes) {
  const out = [];
  for (const home of homes) {
    const seen = new Set();
    for (const dir of home.dirs) for (const rel of (await readdir(dir, { recursive: true })).filter((f) => /\.jsonl(\.zst)?$/.test(f)).sort()) {
      const plain = rel.replace(/\.zst$/, '');
      if (!seen.has(plain)) out.push({ home, file: join(dir, rel) });
      seen.add(plain);
    }
  }
  return out;
}

async function each(items, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += 32) out.push(...await Promise.all(items.slice(i, i + 32).map(fn)));
  return out;
}

/** The requests that are counted, from lists of [session, requests]. With `merge`, equal ones with equal times count once, as in ccusage when no session is known to descend from another. */
function counted(parts, merge = false) {
  const out = [], seen = new Set();
  for (const [session, events] of parts) {
    const repeats = new Map();
    for (const e of events) {
      const equal = `${e.ts}|${e.raw}|${e.model}`, nth = repeats.get(equal) ?? 0, key = `${equal}|${nth}`, entry = `${merge && !e.elsewhere ? '' : session}|${key}`;
      repeats.set(equal, nth + 1);
      if (!seen.has(entry)) out.push({ session, e, key });
      seen.add(entry);
    }
  }
  return out;
}
const size = (list) => list.reduce((n, { e }) => n + e.counts[0] + e.counts[3], 0);

/** May one request be counted in two sessions? Yes when both have the same running total (or counts, without one), unless their turn ids differ. */
function doubled(list) {
  const groups = new Map();
  for (const { session, e } of list) {
    const key = e.total || e.raw, turns = groups.get(key) ?? new Map();
    groups.set(key, turns.set(e.turn, (turns.get(e.turn) ?? new Set()).add(session)));
  }
  return [...groups.values()].some((turns) => [...turns.values()].some((s) => s.size > 1) || (turns.has(null) && new Set([...turns.values()].flatMap((s) => [...s])).size > 1));
}

/** Do two sessions have the same turn and counts, but no running total in common? Then a copy was written with new totals. */
const recounted = (list) => Map.groupBy(list.filter(({ e }) => e.turn), ({ e }) => `${e.turn}|${e.raw}`).values().some((group) => {
  const sessions = new Set(group.map((c) => c.session)).size;
  return sessions > 1 && !Map.groupBy(group, ({ e }) => e.total).values().some((g) => new Set(g.map((c) => c.session)).size === sessions);
});

/** Could ccusage take requests of two sessions for one, because their times and counts are equal? Those outside a `changed` family were like that before. */
const confused = (list) => Map.groupBy(list, ({ key }) => key).values().some((group) => group.some((c) => c.changed) && group.some((c) => c.session !== group[0].session));

/**
 * Rebuilds the missing sessions of one family: `root`, the missing sessions forked from it (`kids`), and the forks of
 * each that still exist (`forks`). `ancestor` holds the requests of the existing session that `root` was forked from.
 */
function rebuild(root, ancestor) {
  const nodes = [root];
  for (const n of nodes) nodes.push(...n.kids); // originals before their forks
  const forks = nodes.flatMap((n) => n.forks.map((f) => ({ ...f, node: n, name: f.id ?? f.file, head: f.events.slice(0, f.window) })));
  /** Through which direct fork of `n` a session descends from it, or null. */
  const branch = (f, n) => { let name = f.name, at = f.node; while (at && at !== n) { name = at.id; at = at.up; } return at ? name : null; };
  for (const n of nodes) {
    n.events = [];
    // Only what is counted in two branches needs an original. The rebuilt one ends with the last such request.
    const where = new Map(), note = ({ key }, b) => where.set(key, where.has(key) && where.get(key) !== b ? 'several' : b);
    const below = forks.filter((f) => branch(f, n) !== null);
    for (const e of ancestor) if (!e.lost) note(e, null);
    for (const f of forks) for (const e of f.head.slice(0, f.open)) note(e, branch(f, n));
    for (const f of below) for (let i = f.open - 1; i >= n.events.length; i--) if (where.get(f.head[i].key) === 'several') {
      n.home = f.home;
      n.events = f.head.slice(0, i + 1);
    }
    // The oldest copy has the best date. ccusage ignores whatever is dated after the fork. A time before the fork also
    // cannot equal that of a request the fork made itself.
    n.events = n.events.map((e) => ({ ...e }));
    for (const f of below) {
      const { count, shift } = removed(f.head, n.events), wrong = unproven(f.head, n.events);
      for (let i = 0; i < (wrong < 0 ? count : wrong); i++) { const e = n.events[shift + i]; e.ts = Math.min(e.ts, f.head[i].ts, f.at - 1 || Infinity); }
    }
    let up = n.up;
    while (up && !up.events.length) up = up.up;
    // End it before the first request that ccusage would take for another one.
    for (let cut = 0; cut >= 0;) {
      cut = up ? unproven(n.events, up.events) : -1;
      for (const f of forks.filter((f) => f.node === n)) {
        const seen = visible(n.events, f.at), i = unproven(f.head, seen, f.open);
        if (cut < 0 && i >= 0) cut = removed(f.head, seen).shift ? seen.length - 1 : i;
      }
      if (cut >= 0) n.events.length = cut;
    }
    n.original = up?.events ?? [];
    n.from = up?.id;
    if (!up && root.above) {
      // Its time decides how much of the ancestor ccusage compares: up to the last request they share.
      const known = new Set(n.events.map((e) => e.key)), last = ancestor.findLastIndex((e) => known.has(e.key));
      const at = ancestor.slice(0, last + 1).reduce((t, e) => Math.max(t, e.ts), 0), seen = last < 0 ? [] : visible(ancestor, at);
      if (last >= 0 && unproven(n.events, seen) < 0) Object.assign(n, { from: root.above.id, at, original: seen });
    }
  }
  const old = ['ancestor', ancestor.filter((e) => e.elsewhere || !e.lost)];
  const now = forks.map((f) => [f.name, f.head.slice(0, f.open)]), later = [...nodes.map((n) => [n.id, n.events.slice(removed(n.events, n.original).count)]),
    ...forks.map((f) => [f.name, f.head.slice(removed(f.head, visible(f.node.events, f.at)).count, f.open)])];
  const before = counted([old, ...now], true), after = counted([old, ...later]), better = size(after) < size(before);
  const sent = counted([...(better ? later : now), ...forks.map((f) => [f.name, f.events.slice(f.window)])]).map((c) => ({ ...c, changed: better }));
  // Without the first line of a missing session, nobody knows whether it was a fork too. A subagent usually starts empty
  // and then has none of its lines.
  const unknown = root.unknown && forks.some((f) => f.open && !(f.spawned && f.head[0].late));
  const rewritten = recounted([old, ...now].flatMap(([session, events]) => events.map((e) => ({ session, e }))));
  return { originals: nodes.filter((n) => n.events.length), before, after, better, sent, unknown: unknown || rewritten };
}

/** Decides which missing originals to rebuild, and whether anything may still be counted twice. */
async function plan(homes) {
  const heads = await each(await rollouts(homes), readHead), byId = Map.groupBy(heads, (h) => h.id);
  const present = (id, except) => (id ? byId.get(id)?.find((h) => h.file !== except) : undefined);
  const forks = await each(heads.filter((h) => h.parent && !present(h.parent, h.file)), readRequests);
  const origins = new Map(forks.flatMap((f) => [...f.origins])), nodes = new Map();
  const node = (id) => {
    if (nodes.has(id)) return nodes.get(id);
    const n = { id, kids: [], forks: [], above: present(origins.get(id)), unknown: !origins.has(id), linking: true };
    nodes.set(id, n);
    const up = origins.get(id) && !n.above ? node(origins.get(id)) : null;
    if (up?.linking) n.unknown = true; // a circle
    else if (up) { n.up = up; up.kids.push(n); }
    n.linking = false;
    return n;
  };
  for (const f of forks) node(f.parent).forks.push(f);

  // The requests of an existing session. ccusage counts some in its original (`elsewhere`) and some nowhere (`lost`).
  // A copy of a lost one must stay. Its original can be a session that another family rebuilds.
  const history = async (h, path = [h]) => {
    if (!h.events) await readRequests(h);
    const parent = present(h.parent, h.file), missing = parent ? null : nodes.get(h.parent);
    const original = missing ? (await family(missing))?.better && missing.events : parent && !path.includes(parent) && await history(parent, [...path, parent]);
    const known = original ? visible(original, h.at) : [];
    const head = h.events.slice(0, h.window), { count } = removed(head, known), wrong = unproven(head, known);
    return h.events.map((e, i) => ({ ...e, late: false, elsewhere: i < count, lost: Boolean(h.parent) && (i < count ? wrong >= 0 && i >= wrong : i >= h.open && i < h.window) }));
  };
  const done = new Map(), family = async (n) => {
    while (n.up) n = n.up;
    if (!done.has(n)) {
      done.set(n, null);
      const ancestor = n.above ? await history(n.above) : [];
      done.set(n, rebuild(n, n.above ? ancestor : []));
    } else if (!done.get(n)) { // a circle
      n.above = undefined;
      n.unknown = true;
    }
    return done.get(n);
  };
  for (const n of nodes.values()) await family(n);
  const families = [...done.values()];
  const safe = !confused(families.flatMap((f) => f.sent));
  let uncertain = families.some((f) => f.unknown || doubled(safe && f.better ? f.after : f.before));
  uncertain ||= forks.some((f) => f.open) && heads.some((h) => h.unreadable || (h.broken && [...nodes.keys()].some((id) => basename(h.file).includes(id))));
  // A damaged original can lack a request that several of its forks have.
  const from = new Set([...heads.map((h) => h.parent), ...origins.values()]);
  uncertain ||= heads.some((h) => h.damaged && h.id && from.has(h.id));
  return { originals: safe ? families.filter((f) => f.better).flatMap((f) => f.originals) : [], uncertain };
}

/** The user's speed setting changes prices. Only that one value is taken from the settings file. */
async function serviceTier(home) {
  const found = {}, config = await readFile(join(home, 'config.toml'), 'utf8').catch(() => '');
  let table = '';
  for (const line of config.split(/\r?\n/)) {
    table = /^\s*\[+\s*(.*?)\s*\]+\s*(?:#.*)?$/.exec(line)?.[1].replace(/["']/g, '') ?? table;
    const [, key, value] = /^\s*(profile|service_tier)\s*=\s*["']([^"']*)["']/.exec(line) ?? [];
    if (key) found[`${table}.${key}`] ??= value;
  }
  const tier = found[`profiles.${found['.profile']}.service_tier`] ?? found['.service_tier'];
  return /^[a-z]+$/.test(tier ?? '') ? tier : null;
}

function record({ id, from, at, events }) {
  const out = [{ timestamp: at === undefined ? at : new Date(at).toISOString(), type: 'session_meta', payload: { id, forked_from_id: from } }];
  let model = null, tier = null;
  for (const e of events) {
    const timestamp = new Date(e.ts).toISOString();
    if (e.model !== model) out.push({ timestamp, type: 'turn_context', payload: { model: model = e.model } });
    if (e.tier !== tier) out.push({ timestamp, type: 'event_msg', payload: { type: 'thread_settings_applied', thread_settings: { service_tier: tier = e.tier } } });
    out.push({ timestamp, type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: Object.fromEntries(COUNTERS.map(([name], i) => [name, e.counts[i]])) } } });
  }
  return out.map((o) => JSON.stringify(o)).join('\n') + '\n';
}

/**
 * Call when ccusage warns that the original of a forked Codex session is missing.
 * `run(env)` must repeat the reports with the given environment. It is called only when that corrects something.
 * @returns {Promise<{ result?: any, uncertain: boolean }>} `result` is what `run` returned. When `uncertain`, usage may still be counted twice.
 */
export async function repairForks(env, run) {
  let temp;
  try {
    const homes = await codexHomes(env);
    const { originals, uncertain } = await plan(homes);
    if (!originals.length) return { uncertain };
    temp = await mkdtemp(join(tmpdir(), 'usage-forks-'));
    const list = homes.map((h) => h.path);
    for (const [i, home] of homes.entries()) {
      const own = originals.filter((o) => o.home === home), dir = join(temp, String(i)), tier = await serviceTier(home.path);
      if (!own.length) continue;
      await mkdir(join(dir, 'sessions'), { recursive: true });
      if (tier) await writeFile(join(dir, 'config.toml'), `service_tier = "${tier}"\n`);
      for (const [n, o] of own.entries()) await writeFile(join(dir, 'sessions', `${n}.jsonl`), record(o));
      list.push(dir);
    }
    if (list.some((p) => p.includes(','))) return { uncertain: true }; // ccusage separates folders with commas
    return { result: await run({ ...env, CODEX_HOME: list.join(',') }), uncertain };
  } catch {
    return { uncertain: true }; // the first report still stands; error details could contain paths
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}
