// Builds a synthetic home directory containing usage records for each tool.
// All content is invented; no real prompts, paths, or identifiers.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const put = (root, rel, body) => {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
};
const jsonl = (items) => items.map((i) => (typeof i === 'string' ? i : JSON.stringify(i))).join('\n') + '\n';

const claude = (id, ts, model, usage, extra = {}) => ({
  type: 'assistant', timestamp: ts, sessionId: 'synthetic-session', requestId: `req_${id}`, version: '2.0.0',
  message: { id: `msg_${id}`, role: 'assistant', model, usage, content: [{ type: 'text', text: 'SECRET-PROMPT-MARKER' }] }, ...extra,
});

export function buildHome(root) {
  const u = (i, o, w = 0, r = 0) => ({ input_tokens: i, output_tokens: o, cache_creation_input_tokens: w, cache_read_input_tokens: r });
  const first = claude('a1', '2026-01-05T12:00:00.000Z', 'claude-sonnet-4-20250514', u(1000, 200, 300, 4000));
  put(root, '.claude/projects/C--work-alpha/s1.jsonl', jsonl([
    first,
    first, // exact duplicate: must be counted once
    '{"type":"assistant","timestamp":"2026-01-05T12:0', // truncated line
    'not json at all',
    { type: 'user', timestamp: '2026-01-05T12:01:00.000Z', message: { role: 'user', content: 'SECRET-PROMPT-MARKER' } },
    claude('a2', '2026-01-06T12:00:00.000Z', 'claude-opus-4-20250514', u(500, 100)),
    // Older record: no requestId, no cache fields, carries a stored cost.
    { type: 'assistant', timestamp: '2026-01-06T13:00:00.000Z', costUSD: 99, message: { id: 'msg_old', model: 'claude-sonnet-4-20250514', usage: { input_tokens: 10, output_tokens: 5 } } },
  ]));
  put(root, '.claude/projects/C--work-beta/s2.jsonl', jsonl([
    first, // same message seen in a resumed session: must be counted once
    claude('b1', '2026-02-02T12:00:00.000Z', 'mystery-model-9000', u(700, 70)),
  ]));

  const cu = (i, c, o, r) => ({ input_tokens: i, cached_input_tokens: c, output_tokens: o, reasoning_output_tokens: r, total_tokens: i + o });
  put(root, '.codex/sessions/2026/01/06/rollout-2026-01-06T10-00-00-11111111-1111-4111-8111-111111111111.jsonl', jsonl([
    { timestamp: '2026-01-06T10:00:00.000Z', type: 'session_meta', payload: { id: '11111111-1111-4111-8111-111111111111', timestamp: '2026-01-06T10:00:00.000Z', cwd: '/work/alpha' } },
    { timestamp: '2026-01-06T10:00:01.000Z', type: 'turn_context', payload: { model: 'gpt-5', cwd: '/work/alpha' } },
    { timestamp: '2026-01-06T10:00:02.000Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: cu(1000, 400, 200, 50), last_token_usage: cu(1000, 400, 200, 50) } } },
    // Repeated cumulative snapshot: must not add usage.
    { timestamp: '2026-01-06T10:00:03.000Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: cu(1000, 400, 200, 50), last_token_usage: cu(1000, 400, 200, 50) } } },
    { timestamp: '2026-01-06T10:05:00.000Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: cu(3000, 1400, 500, 80), last_token_usage: cu(2000, 1000, 300, 30) } } },
  ]));

  put(root, '.gemini/tmp/synthetic/chats/session-1.json', JSON.stringify({
    sessionId: 'gem-1', projectHash: 'synthetic', startTime: '2026-01-07T12:00:00.000Z', lastUpdated: '2026-01-07T12:05:00.000Z',
    messages: [
      { id: 'g0', type: 'user', timestamp: '2026-01-07T12:00:00.000Z', content: 'SECRET-PROMPT-MARKER' },
      { id: 'g1', type: 'gemini', timestamp: '2026-01-07T12:00:05.000Z', model: 'gemini-2.5-pro', content: '', tokens: { input: 1000, output: 100, cached: 600, thoughts: 40, tool: 0, total: 1140 } },
      { id: 'g2', type: 'gemini', timestamp: '2026-01-07T12:01:05.000Z', model: 'gemini-2.5-flash', content: '', tokens: { input: 200, output: 20, cached: 0, thoughts: 8, tool: 0, total: 228 } },
    ],
  }));

  const oc = (id, t, model, provider, tokens, cost = 0) => JSON.stringify({
    id, sessionID: 'ses_1', role: 'assistant', modelID: model, providerID: provider, cost, tokens,
    time: { created: Date.parse(t), completed: Date.parse(t) + 1000 }, path: { cwd: '/work/alpha', root: '/work/alpha' },
  });
  put(root, '.local/share/opencode/storage/session/p1/ses_1.json', JSON.stringify({ id: 'ses_1', projectID: 'p1', directory: '/work/alpha', title: 'SECRET-PROMPT-MARKER', time: { created: Date.parse('2026-01-08T12:00:00Z') } }));
  put(root, '.local/share/opencode/storage/message/ses_1/msg_1.json', oc('msg_1', '2026-01-08T12:00:00Z', 'claude-sonnet-4-20250514', 'anthropic', { input: 100, output: 50, reasoning: 0, cache: { read: 1000, write: 20 } }));
  put(root, '.local/share/opencode/storage/message/ses_1/msg_2.json', oc('msg_2', '2026-01-08T12:10:00Z', 'gpt-5', 'openai', { input: 300, output: 60, reasoning: 25, cache: { read: 0, write: 0 } }));
  put(root, '.local/share/opencode/storage/message/ses_1/msg_bad.json', '{"id":"msg_bad","role":');
  return root;
}
