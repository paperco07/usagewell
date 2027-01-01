// Plain-language list of what a card makes public. Used by the builder and by the SVG's own description. Pure.
import { BRAND } from '../core/brand.js';
import { RANGE_NAMES } from './options.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-01-05" to "Jan 5, 2026"; shorter keys to "Jan 2026" or "2026". */
export function formatDate(key, withYear = true) {
  const [y, m, d] = key.split('-');
  if (!m) return y;
  if (!d) return `${MONTHS[m - 1]} ${y}`;
  return `${MONTHS[m - 1]} ${Number(d)}${withYear ? `, ${y}` : ''}`;
}
export function formatShare(share) {
  if (share > 0 && share < 0.01) return '<1%';
  if (share > 0.99 && share < 1) return '>99%';
  return `${Math.round(share * 100)}%`;
}
/** Without dates when the card hides them. */
export function activityCaption({ unit, start, end }) {
  if (!start) return `Tokens per ${unit}`;
  if (unit === 'month' || unit === 'year') { const n = unit === 'year' ? 4 : 7; return `Tokens per ${unit}, ${formatDate(start.slice(0, n))} to ${formatDate(end.slice(0, n))}`; }
  return `Tokens per ${unit}, ${formatDate(start, start.slice(0, 4) !== end.slice(0, 4))} to ${formatDate(end)}`;
}
export const rangeText = (data) => `${RANGE_NAMES[data.range]}${data.someTools ? ', selected tools' : ''}`;

export function describeStat(s) {
  if (s.bins) return `${activityCaption(s.bins)}: relative height only, no exact counts`;
  if (s.parts) return `${s.label}: ${s.parts.length ? s.parts.map((p) => `${p.name} ${formatShare(p.share)}`).join(', ') : 'no usage'}`;
  return `${s.label}: ${s.value}`;
}
export function describeCard(data, options) {
  return [
    ...(options.title ? [`Title: ${options.title}`] : []),
    `Period: ${rangeText(data)}`,
    ...data.stats.map(describeStat),
    ...(data.updated ? [`Updated: ${formatDate(data.updated)}`] : []),
    ...(options.showBranding ? [`Made with ${BRAND.name}`] : []),
  ];
}
