// Writes invented usage records for screenshots and UI checks: node scripts/build-demo-home.js <new-dir>
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = process.argv[2];
if (!root || existsSync(root)) { console.error('Usage: node scripts/build-demo-home.js <directory that does not exist yet>'); process.exit(1); }
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const int = (a, b) => Math.floor(a + rnd() * (b - a));
const put = (rel, body) => { const f = join(root, rel); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, body); };
const DAYS = 200, today = new Date();
const projects = ['C--work-harbor-api', 'C--work-pixel-garden', 'C--work-notes-app', 'C--work-dotfiles'];
const claudeLines = Object.fromEntries(projects.map((p) => [p, []]));
const gemini = [];
let id = 0;
for (let back = DAYS; back >= 0; back--) {
  const d = new Date(today.getTime() - back * 86_400_000);
  const weekend = [0, 6].includes(d.getDay());
  if (back > 12 && rnd() < (weekend ? 0.65 : 0.12)) continue;
  const scale = (weekend ? 0.4 : 1) * (0.5 + (DAYS - back) / DAYS);
  const at = (m) => new Date(Math.min(new Date(d).setHours(9, m, 0, 0), today.getTime() - 60_000)).toISOString();
  for (let i = 0; i < int(3, 14); i++) {
    const model = rnd() < 0.3 ? 'claude-opus-4-20250514' : rnd() < 0.15 ? 'claude-haiku-4-5-20251001' : 'claude-sonnet-4-20250514';
    claudeLines[projects[Math.floor(rnd() ** 1.7 * projects.length)]].push(JSON.stringify({ type: 'assistant', timestamp: at(i), sessionId: 'demo', requestId: `req_${++id}`, version: '2.0.0',
      message: { id: `msg_${id}`, role: 'assistant', model, content: [], usage: { input_tokens: int(200, 4000 * scale + 300), output_tokens: int(300, 9000 * scale + 400), cache_creation_input_tokens: int(2000, 60000 * scale + 3000), cache_read_input_tokens: int(20000, 900000 * scale + 30000) } } }));
  }
  if (rnd() < 0.6) {
    const uuid = `00000000-0000-4000-8000-${String(back).padStart(12, '0')}`, ts = at(20), u = { input_tokens: int(20000, 700000 * scale + 30000), output_tokens: int(1000, 24000 * scale + 2000), reasoning_output_tokens: 0 };
    u.cached_input_tokens = Math.floor(u.input_tokens * 0.8); u.total_tokens = u.input_tokens + u.output_tokens;
    const day = ts.slice(0, 10);
    put(`.codex/sessions/${day.replaceAll('-', '/')}/rollout-${day}T09-20-00-${uuid}.jsonl`, [
      { timestamp: ts, type: 'session_meta', payload: { id: uuid, timestamp: ts, cwd: '/work' } },
      { timestamp: ts, type: 'turn_context', payload: { model: rnd() < 0.5 ? 'gpt-5' : 'gpt-5-codex' } },
      { timestamp: ts, type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: u, last_token_usage: u } } }].map((x) => JSON.stringify(x)).join('\n'));
  }
  if (rnd() < 0.25) {
    const input = int(5000, 200000), cached = Math.floor(input * 0.4), output = int(500, 8000), thoughts = int(200, 3000);
    gemini.push({ id: `g${back}`, type: 'gemini', timestamp: at(30), model: rnd() < 0.6 ? 'gemini-2.5-pro' : 'gemini-2.5-flash', content: '', tokens: { input, cached, output, thoughts, tool: 0, total: input + output + thoughts } });
  }
  if (rnd() < 0.2) {
    const t = Date.parse(at(40));
    put(`.local/share/opencode/storage/message/ses_demo/msg_${back}.json`, JSON.stringify({ id: `msg_${back}`, sessionID: 'ses_demo', role: 'assistant', modelID: rnd() < 0.3 ? 'demo-local-model' : 'claude-sonnet-4-20250514', providerID: 'demo', cost: 0,
      tokens: { input: int(1000, 20000), output: int(200, 6000), reasoning: 0, cache: { read: int(0, 90000), write: 0 } }, time: { created: t, completed: t + 1000 } }));
  }
}
for (const [p, lines] of Object.entries(claudeLines)) put(`.claude/projects/${p}/demo.jsonl`, lines.join('\n'));
put('.gemini/tmp/demo/chats/session-demo.json', JSON.stringify({ sessionId: 'demo', projectHash: 'demo', messages: gemini }));
put('.local/share/opencode/storage/session/p/ses_demo.json', JSON.stringify({ id: 'ses_demo', projectID: 'p', directory: '/work', time: { created: Date.now() } }));
console.log(`Demo data written to ${root}. Run with USAGEWELL_DATA_HOME set to that folder.`);
