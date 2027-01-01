import { totals } from '../../../core/aggregate.js';
import { h, segmented, table } from '../dom.js';
import { PERIOD_LABELS, periodLabel, periodsWithUsage } from '../model.js';
import { COST_EXPLAINED, costColumn, stickyHead, tokenColumns, totalColumn, usageChart } from '../shared.js';

const PAGE = 100;

/** Narrow windows leave out the weekday or "Week of", so that every figure fits. */
const periodCell = (key, period) => {
  const text = periodLabel(key, period), [extra] = { daily: /^\w+, /, weekly: /^Week of / }[period]?.exec(text) ?? [''];
  return [extra && h('span', { class: 'when-wide' }, extra), text.slice(extra.length)];
};

export function historyView({ snapshot, selection, range, period, ui, setPeriod }) {
  const { rows } = selection;
  const list = periodsWithUsage(rows, period);
  const host = h('div');
  const draw = (limit) => host.replaceChildren(...[
    stickyHead(table({
      label: `${PERIOD_LABELS[period]} history`, className: 'ledger', rows: list.slice(0, limit), foot: period === 'all' ? null : totals(rows),
      columns: [{ key: 'key', label: 'Period', cell: (r) => (period === 'all' && range !== 'all' ? 'Whole range' : periodCell(r.key, period)), foot: () => 'Total' }, ...tokenColumns, totalColumn, costColumn],
    })),
    list.length > limit && h('button', { type: 'button', class: 'btn more', onclick: () => { draw(Infinity); host.querySelector('.table-wrap').focus(); } }, `Show all ${list.length} periods`),
  ].filter(Boolean));
  draw(PAGE);
  return [
    usageChart({ selection, snapshot, range, period, ui, tableToggle: false, groupBy: segmented({ label: 'Group by', options: [['daily', 'Day'], ['weekly', 'Week'], ['monthly', 'Month'], ['all', 'All']], value: period, onchange: setPeriod }) }),
    h('section', { class: 'panel' }, h('h2', null, `${PERIOD_LABELS[period]} totals`), host,
      h('p', { class: 'fine' }, [`Only periods with usage are listed. Est. cost: ${COST_EXPLAINED.charAt(0).toLowerCase()}${COST_EXPLAINED.slice(1)}`,
        ['weekly', 'monthly'].includes(period) && range !== 'all' && ` The first and last ${period === 'weekly' ? 'weeks' : 'months'} include only the days inside the selected range.`,
        period === 'weekly' && ' Weeks start on Monday.'].filter(Boolean).join(''))),
  ];
}
