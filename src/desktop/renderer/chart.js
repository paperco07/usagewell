// Stacked columns on a continuous time axis, with pointer and keyboard reading.
import { formatField, formatTokens, formatTotalCost } from '../../core/format.js';
import { h, s, table, uid } from './dom.js';
import { axisCost, axisTokens, formatShare, niceScale, periodLabel, seriesName, tickLabel } from './model.js';

const TICK_STEPS = { daily: [1, 2, 7, 14, 28, 56, 91, 182, 364], weekly: [1, 2, 4, 8, 13, 26, 52], monthly: [1, 2, 3, 6, 12, 24] };
export const MIN_BAND = 3;

// Everything drawn is measured from the page's own text size, so window size, zoom, and the text size setting all apply.
const pen = document.createElement('canvas').getContext('2d');
function textMeasure(root) {
  const style = getComputedStyle(root), rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const size = parseFloat(style.getPropertyValue('--text-xs')) * rem;
  return { rem, widest: (texts) => { pen.font = `${size}px ${style.fontFamily}`; return Math.max(...texts.map((t) => pen.measureText(t).width)); } };
}

export const swatch = (key) => h('span', { class: `swatch series-${key}`, 'aria-hidden': 'true' });

/** Top corners rounded, square at the baseline. */
const column = (x, y, w, height, r) => `M${x} ${y + height}V${y + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${y + height}Z`;

/** The size comes from the .chart-plot rule in views/data.css. */
export function timeChart({ buckets, period, measure, series, label }) {
  const cost = measure === 'cost';
  const valueOf = (t) => (cost ? t?.cost ?? 0 : t?.total ?? 0);
  const unit = (b) => (!cost ? ' tokens' : b.cost === null ? '' : ' estimated');
  const describe = (b) => (cost ? formatTotalCost(b) : formatTokens(b.total));
  const max = Math.max(...buckets.map(valueOf));
  const multiYear = buckets[0].key.slice(0, 4) !== buckets.at(-1).key.slice(0, 4);
  const tip = h('div', { class: 'chart-tip', hidden: true });
  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  const plot = h('div', { class: 'chart-plot' }), rule = h('span', { class: 'chart-rem', 'aria-hidden': 'true' });
  const hint = uid('chart-hint');
  const root = h('div', {
    class: 'chart', tabIndex: 0, role: 'group', 'aria-roledescription': 'chart', 'aria-label': label, 'aria-describedby': hint,
  }, plot, rule, tip, live, h('p', { id: hint, class: 'sr-only' }, 'Use the left and right arrow keys to read each period. The Table option lists the same values.'));

  let active = -1, geometry = null, width = 0, height = 0;

  function draw() {
    const { rem, widest } = textMeasure(root);
    const top = 0.75 * rem, right = 0.25 * rem, bottom = 2 * rem;
    const scale = niceScale(max, height > 23 * rem ? 5 : 4);
    const ticks = scale.ticks.map((v) => (cost ? axisCost(v) : axisTokens(v)));
    const left = Math.ceil(widest(ticks) + 0.75 * rem);
    const inner = width - left - right, base = height - bottom, tall = base - top;
    const band = inner / buckets.length;
    const gap = band >= 8 ? 2 : band >= 4 ? 1 : 0.5;
    const w = band < 12 ? Math.max(1, band - gap) : Math.min(4.5 * rem, band * 0.76);
    const y = (v) => base - (v / scale.max) * tall;
    const x = (i) => left + i * band + (band - w) / 2;
    geometry = { left, band };

    const labelText = (i, withYear) => tickLabel(buckets[i].key, period, withYear);
    const labelWidth = widest(buckets.map((_b, i) => labelText(i, multiYear))) + 1.25 * rem;
    const step = TICK_STEPS[period]?.find((n) => n * band >= labelWidth) ?? buckets.length;
    const shown = [];
    for (let i = buckets.length - 1; i >= 0; i -= step) shown.unshift(i);

    plot.replaceChildren(s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' },
      scale.ticks.map((v, i) => [
        s('line', { class: i === 0 ? 'axis' : 'grid', x1: left, x2: width - right, y1: Math.round(y(v)) + 0.5, y2: Math.round(y(v)) + 0.5 }),
        s('text', { class: 'tick', x: left - 0.6 * rem, y: y(v) + 0.28 * rem, 'text-anchor': 'end' }, ticks[i]),
      ]),
      s('rect', { class: 'hover-band', y: top, height: tall, width: Math.max(band, 2), x: 0, visibility: 'hidden' }),
      buckets.map((b, i) => {
        const parts = series.map((key) => ({ key, value: valueOf(b.series[key]) })).filter((p) => p.value > 0);
        let floor = base;
        return parts.map((p, n) => {
          const topmost = n === parts.length - 1;
          const full = Math.max(topmost && floor === base ? 2 : 0, (p.value / scale.max) * tall);
          const upper = floor - full;
          // Space between segments, unless the segment would vanish.
          const separation = !topmost && full > 4 ? 2 : 0;
          const node = topmost && full >= 4 && w >= 4
            ? s('path', { class: `fill-${p.key}`, d: column(x(i), upper, w, full, Math.min(4, w / 3, full / 2)) })
            : s('rect', { class: `fill-${p.key}`, x: x(i), y: upper + separation, width: w, height: Math.max(0.5, full - separation) });
          floor = upper;
          return node;
        });
      }),
      shown.map((i, n) => {
        const center = left + (i + 0.5) * band;
        const newYear = multiYear && (n === 0 || buckets[i].key.slice(0, 4) !== buckets[shown[n - 1]].key.slice(0, 4));
        const text = labelText(i, newYear);
        const half = widest([text]) / 2;
        const anchor = center + half > width ? 'end' : center - half < left ? 'start' : 'middle';
        return [
          s('line', { class: 'axis', x1: center, x2: center, y1: base, y2: base + 0.3 * rem }),
          s('text', { class: 'tick', x: anchor === 'end' ? width - 1 : anchor === 'start' ? left : center, y: base + 1.4 * rem, 'text-anchor': anchor }, text),
        ];
      })));
    if (active >= 0) show(active);
  }

  function show(i, announce = false) {
    active = i;
    if (!geometry) return;
    const b = buckets[i];
    const marker = plot.querySelector('.hover-band');
    marker.setAttribute('x', geometry.left + i * geometry.band);
    marker.setAttribute('visibility', 'visible');
    const parts = series.filter((key) => b.series[key]).map((key) => [key, b.series[key]]);
    tip.replaceChildren(h('p', { class: 'tip-date' }, periodLabel(b.key, period)),
      ...(b.empty ? [h('p', { class: 'tip-none' }, 'No usage recorded')] : [
        h('p', { class: 'tip-total' }, h('strong', null, describe(b)), unit(b)),
        parts.length > 1 && h('ul', null, parts.map(([key, t]) => h('li', null, swatch(key), h('span', null, seriesName(key)), h('b', null, describe(t))))),
        parts.length === 1 && h('p', { class: 'tip-tool' }, swatch(parts[0][0]), seriesName(parts[0][0])),
      ].filter(Boolean)));
    tip.hidden = false;
    const center = geometry.left + (i + 0.5) * geometry.band, size = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(width - size, center + size + 14 > width ? center - size - 12 : center + 12))}px`;
    // Stay inside the part of the chart that is scrolled into view.
    const box = root.getBoundingClientRect(), view = root.closest('main')?.getBoundingClientRect(), space = 0.5 * parseFloat(getComputedStyle(document.documentElement).fontSize);
    const above = Math.max(0, view?.top ?? 0) - box.top, below = Math.min(innerHeight, view?.bottom ?? innerHeight) - box.top;
    tip.style.top = `${Math.max(space, above + space, Math.min(space, below - tip.offsetHeight - space))}px`;
    if (announce) {
      live.textContent = `${periodLabel(b.key, period)}: ${b.empty ? 'no usage recorded' : `${describe(b)}${unit(b)}. ${parts.map(([k, t]) => `${seriesName(k)} ${describe(t)}`).join(', ')}`}`;
    }
  }
  function hide() {
    active = -1;
    tip.hidden = true;
    plot.querySelector('.hover-band')?.setAttribute('visibility', 'hidden');
  }

  root.addEventListener('pointermove', (e) => {
    if (!geometry) return;
    const i = Math.floor((e.clientX - plot.getBoundingClientRect().left - geometry.left) / geometry.band);
    if (i < 0 || i >= buckets.length) hide(); else if (i !== active) show(i);
  });
  root.addEventListener('pointerleave', hide);
  root.addEventListener('blur', hide);
  root.addEventListener('keydown', (e) => {
    const last = buckets.length - 1, from = active < 0 ? last + 1 : active;
    const to = { ArrowLeft: from - 1, ArrowRight: active < 0 ? last : from + 1, Home: 0, End: last }[e.key];
    if (e.key === 'Escape') hide();
    if (to === undefined) return;
    e.preventDefault();
    show(Math.max(0, Math.min(last, to)), true);
  });

  // Runs before the first paint, then whenever the plot or the text size changes. The drawing never changes the plot's size.
  const watch = new ResizeObserver(() => {
    if (!plot.clientWidth) return;
    width = plot.clientWidth;
    height = plot.clientHeight;
    draw();
  });
  watch.observe(plot);
  watch.observe(rule);
  return root;
}

const TYPES = [['input', 'Input'], ['output', 'Output'], ['cacheRead', 'Cache read'], ['cacheWrite', 'Cache write'], ['other', 'Other']];

/** Shown when only one period is selected: a single column would say nothing the total does not. */
export function toolComposition({ totals, series, measure, title }) {
  const cost = measure === 'cost';
  const parts = series.map((key) => ({ key, t: totals.series[key] })).filter((p) => p.t)
    .map((p) => ({ ...p, value: cost ? p.t.cost ?? 0 : p.t.total }));
  const sum = parts.reduce((n, p) => n + p.value, 0);
  return h('div', { class: 'composition' },
    h('p', { class: 'muted' }, title),
    h('div', { class: 'composition-bar', 'aria-hidden': 'true' }, parts.filter((p) => p.value > 0).map((p) => h('span', { class: `series-${p.key}`, vars: { 'flex-grow': String(p.value / sum) } }))),
    table({
      label: title, rows: parts,
      columns: [{ key: 'tool', label: 'Tool', cell: (p) => [swatch(p.key), seriesName(p.key)] },
        ...(cost ? [{ key: 'share', label: 'Share', num: true, cell: (p) => (sum && p.t.cost !== null ? formatShare(p.value / sum) : '') }, { key: 'cost', label: 'Est. cost', num: true, cell: (p) => formatTotalCost(p.t) }]
          : [...TYPES, ['total', 'Total']].map(([k, label]) => ({ key: k, label, num: true, className: k === 'total' ? 'strong' : null, cell: (p) => h('span', { title: formatField(p.t, k) }, formatField(p.t, k, formatTokens)) }))),
      ],
    }));
}
export { TYPES };
