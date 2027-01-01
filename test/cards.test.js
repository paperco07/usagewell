import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCardData, DEFAULT_OPTIONS, LAYOUTS, normalizeOptions, renderCard, STATS, THEMES } from '../src/cards/index.js';
import { contrast } from '../src/cards/color.js';
import { describeCard } from '../src/cards/describe.js';
import { addDays } from '../src/core/aggregate.js';

const TODAY = '2026-03-10';
const ALL = Object.keys(STATS), LAYOUT_IDS = Object.keys(LAYOUTS);
const row = (back, o = {}) => {
  const r = { source: 'claude', model: 'claude-sonnet-4-20250514', vendor: 'Anthropic', date: addDays(TODAY, -back), input: 100, output: 50, cacheRead: 800, cacheWrite: 40, other: 10, cost: 0.5, costStatus: 'priced', ...o };
  return { ...r, total: r.input + r.output + r.cacheRead + r.cacheWrite + r.other };
};
const snap = (rows, o = {}) => ({
  schemaVersion: 1, generatedAt: '2026-03-10T10:00:00.000Z', today: TODAY, timezone: 'Secret/Zone', customHome: false, engines: [],
  sources: ['claude', 'codex', 'gemini', 'amp'].map((id) => ({ id, name: id, status: 'active' })),
  rows, projectRows: [{ ...row(0), project: 'secret-project' }], warnings: ['secret warning C:\\Users\\me'], ...o,
});
const card = (rows, options) => { const o = normalizeOptions(options); const data = buildCardData(snap(rows), o); return { data, svg: renderCard(data, o) }; };
const value = (rows, id, o) => card(rows, { stats: [id], ...o }).data.stats[0]?.value;

/** Strict enough to catch broken escaping: balanced tags, quoted unique attributes, known entities, legal characters. */
function parseXml(xml) {
  const TOKEN = /<\/([\w-]+)>|<([\w-]+)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/y;
  const stack = [], elements = [];
  let roots = 0;
  // eslint-disable-next-line no-control-regex
  assert.doesNotMatch(xml, /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/);
  assert.ok(xml.isWellFormed(), 'lone surrogate');
  while (TOKEN.lastIndex < xml.length) {
    const at = TOKEN.lastIndex, m = TOKEN.exec(xml);
    assert.ok(m, `not well-formed near: ${xml.slice(at, at + 80)}`);
    const [, close, open, attrs = '', self, text] = m;
    for (const t of [attrs, text ?? '']) assert.doesNotMatch(t, /&(?!(amp|lt|gt|quot|#39);)/);
    if (close) assert.equal(stack.pop(), close);
    if (open) {
      if (!stack.length) roots++;
      const a = [...attrs.matchAll(/([\w:-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]]);
      assert.equal(new Set(a.map(([k]) => k)).size, a.length, 'duplicate attribute');
      elements.push({ name: open, attrs: Object.fromEntries(a) });
      if (!self) stack.push(open);
    }
    if (text?.trim()) assert.ok(stack.length, 'text outside the root');
  }
  assert.deepEqual([stack.length, roots], [0, 1]);
  return elements;
}
const ALLOWED = new Set(['svg', 'title', 'desc', 'style', 'defs', 'clipPath', 'rect', 'g', 'path', 'circle', 'text', 'tspan']);
function assertSafe(svg) {
  const elements = parseXml(svg);
  for (const { name, attrs } of elements) {
    assert.ok(ALLOWED.has(name), `unexpected element ${name}`);
    for (const [k, v] of Object.entries(attrs)) {
      assert.doesNotMatch(k, /^on|href|style/i);
      assert.doesNotMatch(v, /NaN|undefined|Infinity/);
    }
  }
  const css = svg.match(/<style>(.*?)<\/style>/)[1];
  assert.doesNotMatch(css, /url|import|@font-face/i);
  assert.deepEqual([...svg.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]), ['#card-edge']);
  const [{ name, attrs }] = elements;
  assert.equal(name, 'svg');
  assert.equal(attrs.role, 'img');
  assert.equal(attrs.viewBox, `0 0 ${attrs.width} ${attrs.height}`);
  assert.ok(Number(attrs.height) > 40 && Number(attrs.height) < 1200);
  return elements;
}

const HOSTILE = ['</text><script>alert(1)</script>', '"><image href="https://evil.example/x.png"/>', '&amp;&#x41;&bad;', ']]><!--', 'a\u0000b\u0008\u001f\ufffe\ud800c\udc00', 'x'.repeat(5000), '\u202Eevil\u2066', '名'.repeat(80)];
const DATASETS = {
  empty: [], oneDay: [row(0)], old: [row(4000)],
  long: Array.from({ length: 1000 }, (_, i) => row(i, { output: (i * 7919) % 50_000 })),
  ancient: [row(0), { ...row(0), date: '1970-01-01' }],
  huge: [row(0, { input: Number.MAX_SAFE_INTEGER - 900, cost: 1e15 }), row(1, { cost: null, costStatus: 'unpriced' })],
  hostile: HOSTILE.map((model, i) => row(i, { model })),
};

test('exports the documented, frozen choices', () => {
  for (const o of [THEMES, LAYOUTS, STATS, DEFAULT_OPTIONS, DEFAULT_OPTIONS.stats, THEMES.auto, THEMES.auto.colors, LAYOUTS.wide, STATS.cost]) assert.ok(Object.isFrozen(o));
  assert.ok(LAYOUT_IDS.length >= 4 && Object.keys(THEMES).length >= 9);
  assert.ok(!DEFAULT_OPTIONS.stats.includes('cost'));
  assert.deepEqual(normalizeOptions(), normalizeOptions({}));
  assert.deepEqual(normalizeOptions(normalizeOptions()), normalizeOptions());
});

test('every theme and layout gives safe, well-formed, self-contained SVG', () => {
  for (const theme of Object.keys(THEMES)) for (const layout of LAYOUT_IDS) assertSafe(card(DATASETS.long, { theme, layout, stats: ALL, range: '365d' }).svg);
  assert.match(card([], { theme: 'auto' }).svg, /@media \(prefers-color-scheme:dark\)/);
});

test('every layout survives empty, single-day, very long, very large, and hostile data in every range', () => {
  for (const rows of Object.values(DATASETS)) for (const layout of LAYOUT_IDS) for (const range of ['today', '7d', '30d', '365d', 'all']) {
    assertSafe(card(rows, { layout, range, stats: ALL }).svg);
    for (const stat of ['activity', 'models', 'topModel']) assertSafe(card(rows, { layout, range, stats: [stat] }).svg);
  }
});

test('hostile titles are escaped, cleaned, and shortened', () => {
  for (const title of HOSTILE) for (const layout of LAYOUT_IDS) assertSafe(card([row(0)], { title, layout }).svg);
  assert.equal([...normalizeOptions({ title: '名'.repeat(500) }).title].length, 60);
  assert.equal(normalizeOptions({ title: ' a\n\tb \u202E' }).title, 'a b');
});

test('very long names and titles are shortened with an ellipsis', () => {
  for (const ch of ['W', '名', '🚀', 'i']) for (const layout of LAYOUT_IDS) {
    const { svg } = card([row(0, { model: ch.repeat(300) }), row(1, { model: `${ch.repeat(299)}b` })], { layout, stats: ALL, title: ch.repeat(60) });
    for (const [, text] of svg.matchAll(/<text[^>]*>(.*?)<\/text>/g)) assert.ok([...text.replace(/<[^>]*>/g, '')].filter((c) => c === ch).length < 130);
    assert.match(svg, /…/);
  }
});

test('the same input always gives the same output', () => {
  const run = () => card(structuredClone(DATASETS.long), { layout: 'wide', stats: ALL }).svg;
  assert.equal(run(), run());
});

test('privacy: card data holds only what was selected', () => {
  const rows = [row(0), row(1, { source: 'codex', model: 'gpt-secret' }), row(2, { source: 'amp', model: '/home/me/private/llama-3.gguf' }), row(3, { model: 'C:\\Users\\me\\qwen.gguf' })];
  for (const layout of LAYOUT_IDS) {
    const { data, svg } = card(rows, { stats: ['totalTokens'], layout });
    assert.deepEqual(data, { range: '90d', someTools: false, updated: TODAY, stats: [{ id: 'totalTokens', label: 'Total tokens', value: '4.0K' }] });
    assert.doesNotMatch(svg, /secret|claude|codex|amp"|llama|qwen|Users|home|Zone/i);
    const everything = card(rows, { stats: ALL, layout });
    for (const text of [JSON.stringify(everything.data), everything.svg]) {
      assert.doesNotMatch(text, /secret-project|secret warning|Secret\/Zone|Users|home|private/);
      assert.match(text, /llama-3\.gguf/);
    }
  }
  const filtered = card(rows, { stats: ALL, sources: ['claude'] });
  assert.doesNotMatch(JSON.stringify(filtered.data) + filtered.svg, /codex|gpt|amp"|llama/i);
  assert.equal(filtered.data.someTools, true);
  assert.equal(card(rows, { showDate: false, stats: ['input'] }).data.updated, null);
});

test('activity publishes relative levels, not token counts', () => {
  const { bins } = card([row(0, { input: 123_457 }), row(1, { input: 1 })], { stats: ['activity'], range: '7d' }).data.stats[0];
  assert.deepEqual(bins, { unit: 'day', calendar: false, start: '2026-03-04', end: TODAY, levels: [0, 0, 0, 0, 0, 1, 100] });
  assert.equal(card([row(0)], { stats: ['activity'], range: 'today' }).data.stats.length, 0);
  // Longer spans use coarser periods without dropping any usage at the start.
  const units = [[50, 'day'], [400, 'week'], [1500, 'month'], [9000, 'year']].map(([back]) => card([row(back), row(0)], { stats: ['activity'], range: 'all' }).data.stats[0].bins);
  assert.deepEqual(units.map((b) => b.unit), ['day', 'week', 'month', 'year']);
  for (const b of units) assert.ok(b.levels[0] > 0 && b.levels.at(-1) > 0);
});

test('values match hand-calculated totals', () => {
  const rows = [row(0), row(1), row(2, { source: 'codex', model: 'gpt-5', input: 3000 }), row(40)];
  const expected = { totalTokens: '5.9K', input: '3.2K', output: '150', cacheRead: '2.4K', cacheWrite: '120', cost: '$1.50', activeDays: '3', currentStreak: '3 days', longestStreak: '3 days', topModel: 'gpt-5', topTool: 'Codex' };
  for (const [id, v] of Object.entries(expected)) assert.equal(value(rows, id, { range: '30d' }), v, id);
  assert.deepEqual(card(rows, { stats: ['tools'], range: '30d' }).data.stats[0].parts, [{ name: 'Codex', share: 0.661 }, { name: 'Claude Code', share: 0.339 }]);
});

test('cost is a labelled estimate, a lower bound when incomplete, and never $0', () => {
  const unpriced = { cost: null, costStatus: 'unpriced' }, included = { cost: null, costStatus: 'included', model: null };
  assert.equal(value([row(0), row(1, unpriced)], 'cost'), '≥ $0.50');
  assert.equal(value([row(0), row(1, included)], 'cost'), '$0.50');
  for (const rows of [[], [row(0, unpriced)], [row(0, included)], [row(0, { cost: 0 })], [row(0, { cost: 0 }), row(1, unpriced)]]) assert.equal(value(rows, 'cost'), 'Unavailable');
  assert.equal(value([row(0, { cost: 2_500_000 }), row(1, unpriced)], 'cost'), '≥ $2.5M');
  for (const layout of LAYOUT_IDS) assert.match(card([row(0)], { stats: ['cost'], layout }).svg.replace(/<desc.*?<\/desc>/, ''), />API cost estimate</);
});

test('tokens without a model are shown as not attributed, and no smaller model is called the top one', () => {
  const rows = [row(0), row(0, { model: null, input: 9000, cost: null, costStatus: 'included' })];
  assert.equal(value(rows, 'topModel'), 'Not attributed');
  assert.equal(value([row(0), row(0, { model: null, input: 1, cost: null, costStatus: 'unpriced' })], 'topModel'), 'claude-sonnet-4');
  assert.equal(value([row(0, { model: null })], 'topModel'), 'Not attributed');
  assert.equal(value([], 'topModel'), 'None yet');
  assert.deepEqual(card(rows, { stats: ['models'] }).data.stats[0].parts.map((p) => p.name), ['Not attributed', 'claude-sonnet-4']);
});

test('a streak that began before the range is marked as longer', () => {
  const run = (n, from = 0) => Array.from({ length: n }, (_, i) => row(i + from));
  assert.equal(value(run(40), 'currentStreak', { range: '30d' }), '30+ days');
  assert.equal(value(run(40), 'longestStreak', { range: '30d' }), '30+ days');
  assert.equal(value(run(30), 'currentStreak', { range: '30d' }), '30 days');
  assert.equal(value(run(40, 1), 'currentStreak', { range: '30d' }), '29+ days'); // today is not over yet
  assert.equal(value([...run(3), ...run(10, 25)], 'currentStreak', { range: '30d' }), '3 days');
  assert.equal(value([...run(3), ...run(10, 25)], 'longestStreak', { range: '30d' }), '5+ days');
  assert.equal(value(run(1), 'currentStreak', { range: 'all' }), '1 day');
});

test('many models fold into Other and shares stay whole', () => {
  const parts = card(Array.from({ length: 12 }, (_, i) => row(i, { model: `m${i}` })), { stats: ['models'] }).data.stats[0].parts;
  assert.equal(parts.length, 6);
  assert.deepEqual([parts[5].name, parts[5].other], ['Other', true]);
  assert.ok(Math.abs(parts.reduce((s, p) => s + p.share, 0) - 1) < 0.001);
});

test('invalid options are refused with a helpful RangeError', () => {
  const cases = [
    [null, /object/], [[], /object/], [{ nope: 1 }, /Unknown card option "nope"/], [{ theme: 'x' }, /theme "x".*auto/], [{ theme: 'constructor' }, /theme/], [{ theme: 3 }, /theme/],
    [{ layout: 'x' }, /standard, compact/], [{ stats: [] }, /at least one/], [{ stats: 'cost' }, /list/], [{ stats: ['cost', 'nah'] }, /"nah".*totalTokens/],
    [{ range: '5d' }, /30d/], [{ title: 4 }, /title/], [{ sources: 'claude' }, /list/], [{ sources: ['../x'] }, /tool id/],
    [{ colors: { accent: 'red' } }, /accent.*hex/], [{ colors: { accent: '#fff;}*{x:url(//e)}' } }, /hex/], [{ colors: { glow: '#fff' } }, /background, text/], [{ colors: [] }, /object/],
    [{ hideBorder: 'yes' }, /true or false/], [{ showDate: 1 }, /true or false/],
  ];
  for (const [options, message] of cases) assert.throws(() => normalizeOptions(options), (e) => e instanceof RangeError && message.test(e.message), JSON.stringify(options));
  assert.throws(() => buildCardData(snap([]), { sources: ['cluade'] }), /Unknown tool "cluade".*claude/);
  assert.deepEqual(normalizeOptions({ stats: ['cost', 'input', 'cost'], colors: { text: '#ABC' } }).stats, ['cost', 'input']);
  assert.deepEqual(normalizeOptions({ colors: { text: '#ABC' } }).colors, { text: '#aabbcc' });
});

test('options change the card: order, colors, border, branding, date', () => {
  const rows = [row(0)];
  assert.deepEqual(card(rows, { stats: ['output', 'totalTokens'] }).data.stats.map((s) => s.id), ['output', 'totalTokens']);
  const auto = card(rows, { colors: { accent: '#123456' } }).svg;
  assert.equal(auto.match(/\.ac\{fill:#123456\}/g).length, 2);
  const plain = card(rows, { stats: ['input'], showBranding: false, showDate: false, hideBorder: true }).svg;
  assert.doesNotMatch(plain, /Usagewell|Updated|class="bd"/);
  assert.match(card(rows, { stats: ['input'] }).svg, /Usagewell.*Updated Mar 10, 2026/);
  const visible = (o) => card(rows, o).svg.replace(/<(style|title|desc)\b.*?<\/\1>/gs, '');
  for (const layout of Object.keys(LAYOUTS)) assert.match(visible({ layout, stats: ['totalTokens', 'activity'] }), /Updated Mar 10, 2026/, layout);
});

test('built-in themes have AA contrast', () => {
  for (const [id, t] of Object.entries(THEMES)) for (const c of [t.colors, t.darkColors].filter(Boolean)) {
    assert.ok(contrast(c.text, c.background) >= 4.5, `${id} text`);
    assert.ok(contrast(c.muted, c.background) >= 4.5, `${id} muted`);
    assert.ok(contrast(c.accent, c.background) >= 3, `${id} accent`);
  }
  // Labels printed inside split bars, as actually rendered.
  for (const theme of Object.keys(THEMES)) {
    const { svg } = card([row(0)], { theme });
    for (const [, i, fill] of svg.matchAll(/\.s(\d)\{fill:(#\w+)\}/g)) assert.ok([...svg.matchAll(new RegExp(`\\.s${i}\\{fill:${fill}\\}\\.l${i}\\{fill:(#\\w+)\\}`, 'g'))].every((m) => contrast(m[1], fill) >= 4.5), `${theme} shade ${i}`);
  }
});

test('the public list names every selected statistic', () => {
  const o = normalizeOptions({ stats: ALL }), data = buildCardData(snap([row(0), row(1)]), o), lines = describeCard(data, o);
  assert.equal(lines.length, 2 + ALL.length + 2);
  assert.ok(lines.includes('API cost estimate: $1.00'));
});

test('hiding dates removes them everywhere, including the activity chart', () => {
  for (const layout of Object.keys(LAYOUTS)) {
    const { data, svg } = card([row(0), row(200)], { stats: ['totalTokens', 'activity'], range: '365d', layout, showDate: false });
    assert.doesNotMatch(JSON.stringify(data), /\d{4}-\d{2}/, layout);
    const words = svg.replace(/<style>.*?<\/style>/s, '').replace(/<[^>]*>/g, ' ');
    assert.doesNotMatch(words, /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b|20\d\d/, layout);
  }
});

test('a tiny share is neither zero nor the whole', () => {
  const { parts } = card([row(0, { input: 1e9 }), row(0, { model: 'gpt-5', input: 1 })], { stats: ['models'] }).data.stats[0];
  assert.deepEqual(parts.map((p) => p.share), [0.9999, 0.0001]);
});
