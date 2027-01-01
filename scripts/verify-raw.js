// Counts Claude Code and Codex tokens straight from their logs, without ccusage, and compares
// the result with Usagewell. Prints totals only and exits with 1 on any difference. A deliberately simple second
// implementation: it shares no counting code with the app, so that each checks the other.
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { collectSnapshot } from '../src/core/snapshot.js';
import { addDays, filterRows, totals } from '../src/core/aggregate.js';

const home = process.env.USAGEWELL_DATA_HOME || homedir();
const snap = await collectSnapshot();
const until = addDays(snap.today, -1);
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: snap.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayOf = (ts) => fmt.format(new Date(ts));
const files = async (dir) => (existsSync(dir) ? (await readdir(dir, { recursive: true })).filter((f) => /\.jsonl(\.zst)?$/.test(f)).map((f) => join(dir, f)) : []);
// Parses only the lines that match the pattern.
async function* records(file, pattern) {
  let buf = await readFile(file);
  if (file.endsWith('.zst')) buf = zstdDecompressSync(buf);
  for (let start = 0, end; start < buf.length; start = end + 1) {
    end = buf.indexOf(10, start);
    if (end === -1) end = buf.length;
    const line = buf.toString('latin1', start, end); // fast to search
    if (!pattern.test(line)) continue;
    try { yield JSON.parse(buf.toString('utf8', start, end)); } catch { /* truncated line */ }
  }
}
const add = (t, i, o, r, w) => { t.input += i; t.output += o; t.cacheRead += r; t.cacheWrite += w; };
const zero = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

async function claude() {
  const seen = new Map(); let anon = 0;
  for (const f of await files(join(home, '.claude', 'projects'))) for await (const r of records(f, /"usage"/)) {
    const u = r.message?.usage;
    if (!u || !r.timestamp || r.message.model === '<synthetic>') continue;
    const key = r.message.id ? `${r.message.id}` : `anon${anon++}`;
    const size = (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    const old = seen.get(key);
    if (!old || size > old.size) seen.set(key, { size, u, day: dayOf(r.timestamp) });
  }
  const t = zero();
  for (const { u, day } of seen.values()) if (day <= until) add(t, u.input_tokens || 0, u.output_tokens || 0, u.cache_read_input_tokens || 0, u.cache_creation_input_tokens || 0);
  return t;
}
// Codex copies a session's history, usually with its first line, into every fork. Files that name the same session are
// therefore one family, and a request in a family is known by its turn, counters, and running total. Without a turn id,
// the counters decide alone. Its time is not used, because Codex can stamp a copy with the time of the fork.
async function codex() {
  const t = zero(), logs = [], family = new Map(), sessions = new Set(), requests = new Map(), extras = new Map();
  const root = (id) => { while (family.get(id) !== id) id = family.get(id); return id; };
  const sig = (u) => [u.input_tokens, u.cached_input_tokens || 0, u.output_tokens].join();
  for (const d of ['sessions', 'archived_sessions']) for (const f of await files(join(home, '.codex', d))) {
    const log = { ids: [], turns: [], extra: [], marked: false };
    let previous = '', turn = null, owner = null; // newer versions write which session a request belongs to
    for await (const r of records(f, /"(?:session_meta|turn_context|token_usage_record|last_token_usage|thread_settings_applied)"/)) {
      const p = r.payload;
      if (r.type === 'session_meta' && p?.id) { log.ids.push(p.id, ...(p.forked_from_id ? [p.forked_from_id] : [])); continue; }
      if (r.type === 'turn_context') { turn = p?.turn_id || null; continue; }
      if (r.type === 'token_usage_record' || p?.type === 'thread_settings_applied') {
        owner = p.thread_id || owner;
        if (owner && owner === log.ids[0]) log.marked = true;
      }
      if (r.type === 'token_usage_record' && p.usage) { log.extra.push([p.response_id, r.timestamp, p.usage]); continue; }
      const u = p?.info?.last_token_usage;
      if (p?.type !== 'token_count' || !u) continue;
      const running = JSON.stringify(p.info.total_token_usage ?? r.timestamp);
      if (running === previous) continue; // repeated snapshot
      previous = running;
      log.turns.push({ u, ts: r.timestamp, turn, owner, key: `${sig(u)}|${running}` });
    }
    if (!log.ids.length) log.ids.push(f);
    sessions.add(log.ids[0]);
    for (const id of log.ids) if (!family.has(id)) family.set(id, id);
    for (const id of log.ids) family.set(root(id), root(log.ids[0]));
    logs.push(log);
  }
  const gone = new Map();
  for (const { ids, turns, extra, marked } of logs) {
    for (const { u, ts, turn, owner, key } of turns) {
      const id = `${root(ids[0])}|${key}`, alike = requests.get(id) ?? [], old = alike.find((x) => !turn || !x.turn || x.turn === turn);
      // Copied from a deleted session, and marked as such. ccusage leaves these out, see docs/LIMITATIONS.md.
      if (marked && owner && !sessions.has(owner)) gone.set(id, u);
      else if (!old) requests.set(id, [...alike, { u, ts, turn }]);
      else { old.turn ??= turn; if (Date.parse(ts) < Date.parse(old.ts)) old.ts = ts; } // the original is the oldest
    }
    // Requests recorded individually but absent from the turn counters, such as context compaction.
    const counted = new Set(turns.map((x) => sig(x.u)));
    for (const [id, ts, u] of extra) if (!counted.has(sig(u)) && !extras.has(id)) extras.set(id, { u, ts });
  }
  const count = (list, into) => {
    for (const { u, ts } of list) if (dayOf(ts) <= until) {
      const read = u.cached_input_tokens || 0, write = u.cache_write_input_tokens || 0;
      add(into, u.input_tokens - read - write, u.output_tokens, read, write);
    }
    return Object.values(into).reduce((a, b) => a + b, 0);
  };
  count([...requests.values()].flat(), t);
  count(extras.values(), t);
  console.log(`codex   requests recorded outside turn counters: ${count(extras.values(), zero())} tokens`);
  console.log(`codex   left out, copied from deleted sessions: ${[...gone].reduce((n, [id, u]) => n + (requests.has(id) ? 0 : u.input_tokens + u.output_tokens), 0)} tokens`);
  return t;
}
const [c, x] = await Promise.all([claude(), codex()]);
let compared = 0, different = 0;
for (const [id, raw] of [['claude', c], ['codex', x]]) {
  const mine = totals(filterRows(snap.rows, { sources: [id], until }));
  for (const k of Object.keys(raw)) {
    const diff = mine[k] - raw[k];
    compared += raw[k] + mine[k];
    if (diff) different++;
    console.log(`${id.padEnd(7)} ${k.padEnd(11)} app ${mine[k]}  raw ${raw[k]}  diff ${diff} (${raw[k] ? ((diff / raw[k]) * 100).toFixed(3) : '0.000'}%)`);
  }
}
for (const w of snap.warnings) console.log(`warning ${w}`);
const verdict = different ? `FAIL: ${different} of 8 totals differ` : compared ? 'PASS: all 8 totals are equal' : 'FAIL: no Claude Code or Codex usage before today, so nothing was compared';
console.log(verdict);
if (!verdict.startsWith('PASS')) process.exitCode = 1;
