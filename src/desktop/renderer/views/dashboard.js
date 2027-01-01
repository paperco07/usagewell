import { totals } from '../../../core/aggregate.js';
import { sourceName } from '../../../core/catalog.js';
import { formatField, formatInt, formatTokens, formatTotalCost } from '../../../core/format.js';
import { swatch, TYPES } from '../chart.js';
import { code, h, table } from '../dom.js';
import { formatShare, periodLabel, RANGE_PHRASES, seriesOf, shares, timeline } from '../model.js';
import { barColumn, COST_EXPLAINED, COST_SHORT, costColumn, shareColumn, tokenColumns, totalColumn, usageChart } from '../shared.js';

/** The headline: the exact total, and what it would cost at API prices. */
function statement(t, { selection, snapshot, range }) {
  const days = timeline(selection.rows, { period: 'daily', since: selection.filter.since, until: selection.filter.until ?? snapshot.today });
  const used = days.filter((d) => !d.empty), peak = used.reduce((a, b) => (b.total > a.total ? b : a));
  return h('section', { class: 'panel statement', 'aria-label': 'Totals' },
    h('div', { class: 'headline' },
      h('h2', null, `Total usage, ${RANGE_PHRASES[range]}`),
      h('p', { class: 'grand' }, formatInt(t.total), h('span', { class: 'unit' }, ' tokens')),
      days.length > 1 && h('dl', { class: 'headline-facts' },
        h('div', null, h('dt', null, 'Days with usage'), h('dd', null, `${formatInt(used.length)} of ${formatInt(days.length)}`)),
        h('div', null, h('dt', null, 'Busiest day'), h('dd', null, `${periodLabel(peak.key, 'daily')}, ${formatTokens(peak.total)} tokens`)))),
    h('div', { class: 'estimate' },
      h('h2', null, 'API-equivalent estimate'),
      h('p', { class: 'estimate-figure' }, formatTotalCost(t)),
      h('p', { class: 'fine' }, h('span', { class: 'when-tall' }, COST_EXPLAINED), h('span', { class: 'when-short' }, COST_SHORT)),
      t.unpricedTokens > 0 && h('p', { class: 'fine' }, `${formatInt(t.unpricedTokens)} tokens have no known price`, t.cost === null ? '.' : [h('span', { class: 'when-tall' }, ', so the full estimate would be higher'), '.']),
      t.estimatedPricing && h('p', { class: 'fine' }, 'Some prices are approximate, because the exact model or its price is not known.')));
}

/** The total by token type, in exact figures, with each share drawn below its line. */
function breakdown(t) {
  return h('section', { class: 'panel breakdown' }, h('h2', null, 'By token type'),
    table({
      label: 'By token type', foot: t, rows: TYPES.map(([key, label]) => ({ key, label, recorded: !t.unrecorded.includes(key), share: t.total ? t[key] / t.total : 0 })),
      columns: [{ key: 'type', label: 'Type', cell: (r) => [r.label, r.recorded && h('span', { class: 'line-share', 'aria-hidden': 'true' }, h('span', { vars: { width: `${r.share * 100}%` } }))], foot: () => 'Total' },
        { ...shareColumn, className: 'muted', cell: (r) => (r.recorded ? formatShare(r.share) : '') },
        { key: 'tokens', label: 'Tokens', num: true, cell: (r) => formatField(t, r.key), foot: () => formatInt(t.total) }],
    }),
    t.other > 0 && h('p', { class: 'fine' }, 'Other: tokens a tool reports without a category, mostly reasoning.'));
}

function ranked(title, first, rows, series) {
  return h('section', { class: 'panel' }, h('h2', null, title), table({
    label: title, className: 'ranked', rows,
    columns: [{ key: 'name', ...first }, barColumn(series), shareColumn, totalColumn, costColumn],
  }));
}

export function dashboard({ snapshot, selection, range, ui }) {
  const { rows } = selection, t = totals(rows);
  return [
    statement(t, { selection, snapshot, range }),
    h('div', { class: 'overview' }, usageChart({ selection, snapshot, range, ui, summary: false }), breakdown(t)),
    h('div', { class: 'pair' },
      ranked('By tool', { label: 'Tool', cell: (r) => [swatch(seriesOf(r.key)), sourceName(r.key)] }, shares(rows, 'source'), (r) => seriesOf(r.key)),
      ranked('By provider', { label: 'Provider', cell: (r) => r.key }, shares(rows, 'vendor'))),
    h('section', { class: 'panel' }, h('h2', null, 'By model'), table({
      label: 'By model', className: 'wide', rows: shares(rows, 'model'),
      columns: [{ key: 'model', label: 'Model', cell: (r) => (r.key === null ? 'Not attributed to a model' : code(r.key)) }, barColumn(), shareColumn, totalColumn, costColumn, ...tokenColumns],
    }),
    h('p', { class: 'fine' }, 'Providers are inferred from model names. A missing or unrecognized name is listed as Unknown.')),
  ];
}
