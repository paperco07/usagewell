// Pure aggregation shared by the CLI, desktop renderer, exports, and cards. No Node APIs.

import { SOURCES } from './catalog.js';

export const PERIODS = ['daily', 'weekly', 'monthly', 'all'];
export const RANGES = { today: 1, '7d': 7, '30d': 30, '90d': 90, '365d': 365, all: null };
const FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite', 'other', 'total'];
const DAY = 86_400_000;

const toMs = (date) => Date.parse(`${date}T00:00:00Z`);
export const addDays = (date, n) => new Date(toMs(date) + n * DAY).toISOString().slice(0, 10);

/** Weeks start on Monday and are named by that date, matching ccusage. */
export function periodKey(date, period) {
  if (period === 'daily') return date;
  if (period === 'monthly') return date.slice(0, 7);
  if (period === 'all') return 'all';
  if (period === 'weekly') return addDays(date, -((new Date(toMs(date)).getUTCDay() + 6) % 7));
  throw new RangeError(`Unknown period "${period}"`);
}

/** Named range to inclusive dates. */
export function rangeDates(range, today) {
  if (!Object.hasOwn(RANGES, range)) throw new RangeError(`Unknown range "${range}"`);
  const days = RANGES[range];
  return days === null ? {} : { since: addDays(today, 1 - days), until: today };
}

/** Filters are combined; omitted filters match everything. */
export function filterRows(rows, { since, until, sources, models, vendors, projects } = {}) {
  const has = (list, v) => !list?.length || list.includes(v);
  return rows.filter((r) => (!since || r.date >= since) && (!until || r.date <= until)
    && has(sources, r.source) && has(models, r.model) && has(vendors, r.vendor) && has(projects, r.project));
}

/**
 * cost is the sum of known costs, or null when nothing could be priced.
 * unpricedTokens > 0 means cost is a lower bound. A null cost with no unpriced tokens means the
 * cost is already counted in model rows ("included"). `unrecorded` names token types that none of
 * these tools record, so their 0 means unavailable.
 */
export function totals(rows) {
  const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, other: 0, total: 0, cost: null, unpricedTokens: 0, estimatedPricing: false, unrecorded: [] };
  let cost = 0, priced = rows.length === 0;
  for (const r of rows) {
    for (const f of FIELDS) t[f] += r[f];
    if (r.costStatus === 'unpriced') t.unpricedTokens += r.total;
    if (r.costStatus === 'estimated') t.estimatedPricing = true;
    if (r.cost !== null) { cost += r.cost; priced = true; }
  }
  // A zero beside unpriced usage says nothing about the price.
  if (priced && !(cost === 0 && t.unpricedTokens > 0)) t.cost = cost;
  if (rows.length) {
    const lists = [...new Set(rows.map((r) => r.source))].map((id) => SOURCES[id]?.unrecorded ?? []);
    t.unrecorded = lists[0].filter((f) => lists.every((l) => l.includes(f)));
  }
  return t;
}

/** Group by a row field or function. Returns [{ key, ...totals }] in first-seen order. */
export function groupBy(rows, key) {
  const get = typeof key === 'function' ? key : (r) => r[key];
  const map = new Map();
  for (const r of rows) { const k = get(r); map.has(k) ? map.get(k).push(r) : map.set(k, [r]); }
  return [...map].map(([k, list]) => ({ key: k, ...totals(list) }));
}

/** Usage history, oldest first. Only periods with usage are returned. */
export const history = (rows, period) =>
  groupBy(rows, (r) => periodKey(r.date, period)).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

export const breakdown = (rows, key) => groupBy(rows, key).sort((a, b) => b.total - a.total);

/** Activity facts. A current streak may end today or yesterday, so it survives until the day is over. */
export function activity(rows, today) {
  const byDay = history(rows, 'daily').filter((d) => d.total > 0);
  const days = new Set(byDay.map((d) => d.key));
  let longest = 0, run = 0, previous = null;
  for (const { key } of byDay) {
    run = previous && addDays(previous, 1) === key ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = key;
  }
  let current = 0;
  for (let d = days.has(today) ? today : addDays(today, -1); days.has(d); d = addDays(d, -1)) current++;
  const peak = byDay.reduce((best, d) => (!best || d.total > best.total ? d : best), null);
  return { activeDays: days.size, currentStreak: current, longestStreak: longest, firstDay: byDay[0]?.key ?? null, lastDay: byDay.at(-1)?.key ?? null, peakDay: peak && { date: peak.key, total: peak.total } };
}
