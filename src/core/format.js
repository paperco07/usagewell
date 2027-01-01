// Pure display formatting shared by every interface.
export const UNAVAILABLE = 'Unavailable';
export const INCLUDED = 'In model costs';

export function formatTokens(n) {
  if (n === null || n === undefined) return UNAVAILABLE;
  for (const [size, unit] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) {
    // 999,500 would round to 1000K, so promote it to the next unit.
    if (n >= size * 0.9995 && n >= 1000) return `${(n / size).toFixed(n / size >= 99.95 ? 0 : 1)}${unit}`;
  }
  return String(n);
}
export const formatInt = (n) => (n === null || n === undefined ? UNAVAILABLE : n.toLocaleString('en-US'));

/** One token type from totals(), or "Unavailable" when none of the tools record it. */
export const formatField = (t, field, format = formatInt) => (t.unrecorded?.includes(field) ? UNAVAILABLE : format(t[field]));

export function formatCost(cost) {
  if (cost === null || cost === undefined) return UNAVAILABLE;
  if (cost > 0 && cost < 0.01) return '<$0.01';
  return `$${cost.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
/** Cost from totals(): marks a lower bound when some usage has no known price. */
export const formatTotalCost = (t) => (t.cost === null && t.total > 0 && t.unpricedTokens === 0 ? INCLUDED : t.cost !== null && t.unpricedTokens > 0 ? `≥ ${formatCost(t.cost)}` : formatCost(t.cost));
