// The privacy boundary: turns a snapshot into only what the selected statistics publish. Pure.
import { activity, addDays, breakdown, filterRows, periodKey, RANGES, rangeDates, totals } from '../core/aggregate.js';
import { publicModel, UNKNOWN_MODEL, sourceName } from '../core/catalog.js';
import { formatField, formatInt, formatTokens, formatTotalCost, UNAVAILABLE } from '../core/format.js';
import { normalizeOptions, STATS } from './options.js';
import { clean } from './text.js';

const TOP = 5;
const UNATTRIBUTED = 'Not attributed';
const LABELS = { cost: 'API cost estimate' }; // short enough to never be cut off
const MAX_BINS = { standard: 100, compact: 40, wide: 120, breakdown: 100 };
const DAY = 86_400_000;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** Public model name: no folder or service and no release date suffix. */
export function modelLabel(model) {
  const name = publicModel(model);
  if (name === null) return UNATTRIBUTED;
  return clean(name.split('/').at(-1)).replace(/[-@](?:\d{8}|\d{4}-\d{2}-\d{2})$/, '') || UNKNOWN_MODEL;
}
const toolLabel = (id) => clean(sourceName(id)) || 'Unknown tool';

/** Named shares of all tokens, largest first, with the tail folded into "Other". */
function shares(rows, label) {
  const groups = breakdown(rows, label).filter((g) => g.total > 0);
  const total = groups.reduce((sum, g) => sum + g.total, 0);
  const keep = groups.length > TOP + 1 ? TOP : groups.length;
  const parts = groups.slice(0, keep).map((g) => ({ name: g.key, share: g.total / total }));
  if (keep < groups.length) parts.push({ name: 'Other', share: groups.slice(keep).reduce((sum, g) => sum + g.total, 0) / total, other: true });
  // Rounded for a stable file, but never up to the whole or down to nothing.
  return parts.map((p) => ({ ...p, share: p.share === 1 ? 1 : Math.min(0.9999, Math.max(0.0001, Math.round(p.share * 1e4) / 1e4)) }));
}

/** Activity as 0 to 100 relative to the busiest period, so exact daily counts are never published. */
function activityBins(rows, { since, until, first }, layout) {
  let start = since ?? first ?? until;
  if (!since && daysBetween(start, until) < 6) start = addDays(until, -6);
  const days = daysBetween(start, until) + 1;
  if (days < 2) return null; // one bar has nothing to be compared with
  const calendar = layout === 'wide' && days > 120 && days <= 371;
  const max = MAX_BINS[layout];
  const months = (Number(until.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(until.slice(5, 7)) - Number(start.slice(5, 7)) + 1;
  const unit = calendar || days <= max ? 'day' : Math.ceil(days / 7) + 1 <= max ? 'week' : months <= max ? 'month' : 'year';
  const keyOf = (date) => (unit === 'day' ? date : unit === 'year' ? date.slice(0, 4) : periodKey(date, unit === 'week' ? 'weekly' : 'monthly'));
  const keys = [];
  if (unit === 'day' || unit === 'week') {
    const step = unit === 'day' ? 1 : 7;
    for (let d = keyOf(start); d <= until; d = addDays(d, step)) keys.push(d);
  } else if (unit === 'month') {
    let [y, m] = start.split('-').map(Number);
    for (let i = 0; i < months; i++, m === 12 ? (y++, m = 1) : m++) keys.push(`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`);
  } else {
    const last = Number(until.slice(0, 4));
    for (let y = Math.max(Number(start.slice(0, 4)), last - max + 1); y <= last; y++) keys.push(String(y).padStart(4, '0'));
  }
  const sums = new Map(keys.map((k) => [k, 0]));
  for (const r of rows) { const k = keyOf(r.date); if (sums.has(k)) sums.set(k, sums.get(k) + r.total); }
  const values = [...sums.values()], peak = Math.max(...values);
  return { unit, calendar, ...(calendar ? { offset: (new Date(`${start}T00:00:00Z`).getUTCDay() + 6) % 7 } : {}), start: unit === 'year' && keys[0] > start ? keys[0] : start, end: until, levels: values.map((v) => (v > 0 ? Math.max(1, Math.round((v / peak) * 100)) : 0)) };
}

const dayCount = (n, more) => `${formatInt(n)}${more ? '+' : ''} ${n === 1 && !more ? 'day' : 'days'}`;

/**
 * Everything a card publishes, and nothing else. Values are already formatted.
 * Statistics that cannot be shown for the range (an activity chart of one day) are left out.
 */
export function buildCardData(snapshot, options) {
  const o = normalizeOptions(options);
  const known = new Set(snapshot.sources.map((s) => s.id));
  const unknown = o.sources.find((id) => !known.has(id));
  if (unknown) throw new RangeError(`Unknown tool "${unknown}" in card sources. Choose from: ${[...known].join(', ')}`);

  const owned = filterRows(snapshot.rows, { sources: o.sources });
  const window = rangeDates(o.range, snapshot.today);
  const rows = filterRows(owned, window);
  const total = totals(rows);
  const facts = activity(rows, snapshot.today);

  // A streak that began before the range is shown as "30+ days", not as if it started with the range.
  const streak = (n, atEdge) => dayCount(n, n > 0 && atEdge);
  const streakReachesPast = () => {
    if (!window.since) return { current: false, longest: false };
    const used = new Set(owned.filter((r) => r.total > 0).map((r) => r.date));
    if (!used.has(addDays(window.since, -1))) return { current: false, longest: false };
    let edge = 0;
    while (edge < RANGES[o.range] && used.has(addDays(window.since, edge))) edge++;
    const idleToday = !used.has(snapshot.today) && edge === RANGES[o.range] - 1;
    return { current: edge > 0 && (edge === RANGES[o.range] || idleToday), longest: edge > 0 && edge === facts.longestStreak };
  };
  // Usage without a model name can be the largest part. Then no model is known to be the top one.
  const top = (label) => breakdown(rows, label).find((g) => g.total > 0)?.key ?? 'None yet';

  const build = {
    totalTokens: () => ({ value: formatTokens(total.total) }),
    input: () => ({ value: formatField(total, 'input', formatTokens) }),
    output: () => ({ value: formatField(total, 'output', formatTokens) }),
    cacheRead: () => ({ value: formatField(total, 'cacheRead', formatTokens) }),
    cacheWrite: () => ({ value: formatField(total, 'cacheWrite', formatTokens) }),
    cost: () => ({ value: costText(total) }),
    activeDays: () => ({ value: formatInt(facts.activeDays) }),
    currentStreak: () => ({ value: streak(facts.currentStreak, streakReachesPast().current) }),
    longestStreak: () => ({ value: streak(facts.longestStreak, streakReachesPast().longest) }),
    topModel: () => ({ value: top((r) => modelLabel(r.model)) }),
    topTool: () => ({ value: top((r) => toolLabel(r.source)) }),
    models: () => ({ parts: shares(rows, (r) => modelLabel(r.model)) }),
    tools: () => ({ parts: shares(rows, (r) => toolLabel(r.source)) }),
    activity: () => {
      const first = rows.reduce((min, r) => (!min || r.date < min ? r.date : min), null);
      const last = rows.reduce((max, r) => (r.date > max ? r.date : max), snapshot.today);
      const bins = activityBins(rows, { since: window.since, until: window.until ?? last, first }, o.layout);
      if (!bins) return null;
      const { start, end, ...rest } = bins;
      return { bins: o.showDate ? bins : rest };
    },
  };
  const stats = o.stats.map((id) => { const s = build[id](); return s && { id, label: LABELS[id] ?? STATS[id].name, ...s }; }).filter(Boolean);
  return { range: o.range, someTools: o.sources.length > 0, updated: o.showDate ? snapshot.today : null, stats };
}

/** Never "$0": a zero or missing estimate means no price is known. */
function costText(t) {
  if (!(t.cost > 0)) return UNAVAILABLE;
  if (t.cost < 100_000) return formatTotalCost(t);
  return `${t.unpricedTokens > 0 ? '≥ ' : ''}$${formatTokens(Math.round(t.cost))}`;
}
