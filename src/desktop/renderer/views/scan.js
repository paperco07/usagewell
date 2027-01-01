// The first read of the records. It shows only steps that were reported, never how much is left, because nobody knows that.
import { h, s } from '../dom.js';

const STEPS = { check: 'Checking ccusage, the bundled reader', read: 'Reading the records of your AI tools', codex: 'Looking at Codex sessions in detail', prepare: 'Preparing your figures' };
const OPTIONAL = new Set(['codex']); // Listed only when it happens.
const SLOW_MS = 10_000;
const MARKS = { done: 'M3.5 8.5 6.5 11.5 12.5 4.5', failed: 'M4.5 4.5l7 7M11.5 4.5l-7 7' };
const SPOKEN = { done: 'Done: ', active: 'Now: ', failed: 'Stopped here: ', next: 'Next: ' };

const order = Object.keys(STEPS);
/** The steps as a list. `is` says how the newest one stands: active or failed. */
function list(reached, is) {
  const newest = order.indexOf(reached.at(-1));
  const shown = order.filter((id, i) => (reached.includes(id) || !OPTIONAL.has(id)) && (is === 'active' || i <= newest));
  return h('ol', { class: 'steps' }, shown.map((id) => {
    const i = order.indexOf(id), now = i < newest ? 'done' : i === newest ? is : 'next';
    return h('li', { 'data-step': id, 'data-is': now },
      s('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, MARKS[now] ? s('path', { d: MARKS[now] }) : s('circle', { cx: 8, cy: 8, r: now === 'active' ? 4 : 2.5 })),
      h('span', null, h('span', { class: 'sr-only' }, SPOKEN[now]), STEPS[id]));
  }));
}

/** One panel for the whole read. It is kept while views change. `say` tells screen readers. */
export function createScan(say) {
  let reached = [], timer;
  const steps = h('div'), slow = h('p', { class: 'fine scan-slow' });
  const node = h('div', { class: 'scan' },
    s('svg', { class: 'scan-mark', viewBox: '0 0 20 20', 'aria-hidden': 'true' }, ['M5 17v-6', 'M10 17V4', 'M15 17V7.5'].map((d) => s('path', { d }))),
    h('div', null, h('h2', null, 'Reading your usage records'), h('p', { class: 'muted' }, 'Everything stays on this computer.'), steps, slow));
  return {
    node,
    start() {
      reached = [];
      slow.textContent = '';
      steps.replaceChildren(list(reached, 'active'));
      say('Reading your usage records');
      clearTimeout(timer);
      timer = setTimeout(() => { slow.textContent = 'Still working. A long history takes more time.'; say(slow.textContent); }, SLOW_MS);
    },
    /** Steps only move forward. Unknown ones are ignored. */
    reach(id) {
      if (!Object.hasOwn(STEPS, id) || order.indexOf(id) <= order.indexOf(reached.at(-1))) return;
      reached.push(id);
      steps.replaceChildren(list(reached, 'active'));
      say(STEPS[id]);
    },
    stop() { clearTimeout(timer); say(''); },
    /** The same list with the step that failed, or nothing when none had begun. */
    failed: () => (reached.length ? list(reached, 'failed') : null),
  };
}
