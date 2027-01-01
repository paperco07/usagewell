// Pieces used by more than one view.
import { formatField, formatInt, formatTokens, formatTotalCost } from '../../core/format.js';
import { MIN_BAND, swatch, timeChart, toolComposition, TYPES } from './chart.js';
import { h, segmented, table } from './dom.js';
import { chartPeriod, daysBetween, formatShare, OTHER_TOOLS, PERIOD_LABELS, periodLabel, PRIMARY, RANGE_PHRASES, seriesName, timeline } from './model.js';

export const tokenColumns = TYPES.map(([key, label]) => ({ key, label, num: true, cell: (r) => h('span', { title: formatField(r, key) }, formatField(r, key, formatTokens)) }));
export const totalColumn = { key: 'total', label: 'Total', num: true, className: 'strong', cell: (r) => h('span', { title: formatInt(r.total) }, formatTokens(r.total)) };
export const costColumn = { key: 'cost', label: 'Est. cost', num: true, cell: formatTotalCost };

export const shareColumn = { key: 'share', label: 'Share', num: true, cell: (r) => formatShare(r.share), foot: () => '' };

/** The share again as a bar. It also leads the eye from a name to its figures. */
export const barColumn = (series) => ({
  key: 'bar', label: h('span', { class: 'sr-only bar-head' }, 'Share as a bar'), className: 'bar-cell', foot: () => '',
  cell: (r) => h('span', { class: `bar${series ? ` series-${series(r)}` : ''}`, 'aria-hidden': 'true' }, h('span', { vars: { width: `${Math.max(r.share * 100, 0.6)}%` } })),
});

/** Keeps the header of a long table in sight. That needs a table that fits, because a sideways scroller would hold the header back. */
export function stickyHead(wrap) {
  // In the next frame, because the class changes the size of what is being observed.
  new ResizeObserver(() => requestAnimationFrame(() => wrap.classList.toggle('fits', wrap.firstChild.offsetWidth <= wrap.clientWidth))).observe(wrap);
  return wrap;
}

export const COST_EXPLAINED = 'What these tokens would cost at published API prices. It is not your subscription spending or a bill.';
export const COST_SHORT = 'Not your subscription spending or a bill.';

const COARSER = { daily: 'weekly', weekly: 'monthly', monthly: null };
const PERIOD_WORDS = { daily: 'day', weekly: 'week', monthly: 'month' };

/**
 * Usage over time with measure and chart/table switches. `ui` keeps the switches between renders.
 * `summary` is false where the page already states the days with usage and the busiest day.
 * With `period`, that grouping is used unless the columns would be too thin to see.
 */
export function usageChart({ selection, snapshot, range, period, ui, tableToggle = true, groupBy = null, summary = true }) {
  const host = h('section', { class: 'panel usage-chart' });
  const until = selection.filter.until ?? snapshot.today;
  const first = selection.filter.since ?? selection.rows.reduce((a, r) => (r.date < a ? r.date : a), snapshot.today);
  const days = daysBetween(first, until);
  let width = ui.width ?? 0, drawn = null;

  function render() {
    let grouping = period ?? chartPeriod(days);
    const wanted = grouping;
    let buckets = timeline(selection.rows, { period: grouping, since: first, until });
    while (COARSER[grouping] && buckets.length * MIN_BAND > width - 4 * parseFloat(getComputedStyle(document.documentElement).fontSize)) {
      grouping = COARSER[grouping];
      buckets = timeline(selection.rows, { period: grouping, since: first, until });
    }
    const state = `${grouping} ${ui.measure} ${ui.mode}`;
    if (state === drawn) return;
    drawn = state;

    const series = [...PRIMARY, OTHER_TOOLS].filter((k) => buckets.some((b) => b.series[k]));
    const cost = ui.measure === 'cost';
    const single = buckets.length === 1;
    const what = cost ? 'API-equivalent estimate' : 'Tokens';
    const title = single ? `${what} by tool, ${RANGE_PHRASES[range]}` : `${what} per ${PERIOD_WORDS[grouping]}, ${RANGE_PHRASES[range]}`;
    const switchTo = (key) => (value) => {
      ui[key] = value;
      render();
      host.querySelector(`input[value="${value}"]`)?.focus();
    };
    const asTable = tableToggle && ui.mode === 'table' && !single;
    const noPrices = cost && buckets.every((b) => b.cost === null || b.empty);
    const note = chartNote({ buckets, grouping, wanted, period, single, cost: cost && !noPrices, noChart: noPrices, asTable, summary: summary || grouping !== 'daily' });
    const reading = host.contains(document.activeElement) && document.activeElement.matches('.chart');
    host.replaceChildren(...[
      h('header', { class: 'section-head' }, h('h2', null, single ? `${what} by tool` : `${what} per ${PERIOD_WORDS[grouping]}`),
        h('div', { class: 'section-tools' }, groupBy,
          segmented({ label: 'Measure', options: [['total', 'Tokens'], ['cost', 'Est. cost']], value: ui.measure, onchange: switchTo('measure') }),
          tableToggle && !single && segmented({ label: 'Show as', options: [['chart', 'Chart'], ['table', 'Table']], value: ui.mode, onchange: switchTo('mode') }))),
      single ? toolComposition({ totals: buckets[0], series, measure: ui.measure, title: periodLabel(range === 'today' ? snapshot.today : buckets[0].key, range === 'today' ? 'daily' : grouping) })
        : asTable ? table({
          label: title, className: 'chart-table', rows: [...buckets].reverse(),
          columns: [{ key: 'key', label: 'Period', cell: (b) => periodLabel(b.key, grouping) },
            ...series.map((k) => ({ key: k, label: seriesName(k), num: true, cell: (b) => (b.series[k] ? (cost ? formatTotalCost(b.series[k]) : formatTokens(b.series[k].total)) : h('span', { class: 'muted' }, b.empty || cost ? '' : '0')) })),
            { key: 'sum', label: 'Total', num: true, className: 'strong', cell: (b) => (b.empty ? h('span', { class: 'muted' }, 'No usage') : cost ? formatTotalCost(b) : formatTokens(b.total)) }],
        })
          : noPrices ? h('p', { class: 'notice' }, 'No price is known for the usage in this range, so there is no estimate to chart.')
            : timeChart({ buckets, period: grouping, measure: ui.measure, series, label: `${title}. ${buckets.filter((b) => !b.empty).length} of ${buckets.length} ${PERIOD_WORDS[grouping]}s have usage.` }),
      h('footer', { class: 'chart-foot' },
        !single && !asTable && !noPrices && h('ul', { class: 'legend', 'aria-label': 'Colors' }, series.map((k) => h('li', null, swatch(k), seriesName(k)))),
        note && h('p', { class: 'chart-note fine' }, note))].filter(Boolean));
    if (reading) host.querySelector('.chart')?.focus({ preventScroll: true });
  }

  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width > 0 && Math.abs(entry.contentRect.width - width) > 1) {
      width = ui.width = entry.contentRect.width;
      requestAnimationFrame(render); // Drawing changes the height, which must not happen inside the observer.
    }
  }).observe(host);
  // Drawing at the last known width avoids an empty frame when a filter changes.
  if (width) render();
  return host;
}

function chartNote({ buckets, grouping, wanted, period, single, cost, noChart, asTable, summary }) {
  const notes = [];
  if (!single) {
    const used = buckets.filter((b) => !b.empty);
    const peak = used.reduce((a, b) => (b.total > a.total ? b : a));
    const word = PERIOD_WORDS[grouping];
    if (summary) notes.push(`Usage on ${used.length} of ${buckets.length} ${word}s.`, `Busiest: ${periodLabel(peak.key, grouping)}, ${formatTokens(peak.total)} tokens.`);
    if (!asTable && !noChart && (used.length < buckets.length || (cost && used.some((b) => b.cost === null)))) notes.push(cost && used.some((b) => b.cost === null) ? `An empty ${word} means no usage or no known price. Point at it to see which.` : `An empty ${word} means no usage was recorded.`);
  }
  if (period && grouping !== wanted) notes.push(`The chart is grouped ${PERIOD_LABELS[grouping].toLowerCase()} so its columns stay readable; the table below is ${PERIOD_LABELS[wanted].toLowerCase()}.`);
  if (cost && buckets.some((b) => b.unpricedTokens > 0)) notes.push('Usage without a known price is left out, so marked values (≥) are minimums.');
  return notes.join(' ');
}

