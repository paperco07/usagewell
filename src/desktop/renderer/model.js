// Pure view calculations on top of the shared aggregation code. No DOM.
import { addDays, breakdown, filterRows, groupBy, history, periodKey, rangeDates, totals } from '../../core/aggregate.js';
import { SOURCES, sourceName } from '../../core/catalog.js';
import { formatTokens } from '../../core/format.js';

export const RANGE_LABELS = { today: 'Today', '7d': '7 days', '30d': '30 days', '90d': '90 days', '365d': '365 days', all: 'All time' };
export const RANGE_PHRASES = { today: 'today', '7d': 'last 7 days', '30d': 'last 30 days', '90d': 'last 90 days', '365d': 'last 365 days', all: 'all time' };
export const PERIOD_LABELS = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', all: 'All time' };
export const PRIMARY = Object.keys(SOURCES).filter((id) => SOURCES[id].primary);
export const OTHER_TOOLS = 'other-tools';

/** Tools that have rows, primary tools first, then by name. */
export function activeTools(snapshot) {
  const ids = [...new Set(snapshot.rows.map((r) => r.source))];
  const rank = (id) => (PRIMARY.includes(id) ? PRIMARY.indexOf(id) : PRIMARY.length);
  return ids.sort((a, b) => rank(a) - rank(b) || sourceName(a).localeCompare(sourceName(b)));
}

/** Applies the global range and tool filters. `filter` can be passed to the export functions unchanged. */
export function select(snapshot, { range, hidden = new Set() }) {
  const tools = activeTools(snapshot);
  const shown = tools.filter((id) => !hidden.has(id));
  const filter = { ...rangeDates(range, snapshot.today), ...(shown.length < tools.length ? { sources: shown } : {}) };
  // An empty list means "everything" to filterRows, so no tools has to be handled here.
  const none = tools.length > 0 && shown.length === 0;
  return { filter, tools, shown, none, rows: none ? [] : filterRows(snapshot.rows, filter), projectRows: none ? [] : filterRows(snapshot.projectRows, filter) };
}

export const seriesOf = (source) => (PRIMARY.includes(source) ? source : OTHER_TOOLS);
export const seriesName = (key) => (key === OTHER_TOOLS ? 'Other tools' : sourceName(key));

const nextKey = (key, period) => {
  if (period === 'daily') return addDays(key, 1);
  if (period === 'weekly') return addDays(key, 7);
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/** Every period between two dates, including those without usage. */
export function periodKeys(since, until, period) {
  if (period === 'all') return ['all'];
  const last = periodKey(until, period), keys = [];
  for (let k = periodKey(since, period); k <= last && keys.length < 50_000; k = nextKey(k, period)) keys.push(k);
  return keys;
}

/** Continuous time buckets with per-tool totals. A bucket without rows has empty: true. */
export function timeline(rows, { period, since, until }) {
  if (!rows.length) return [];
  let first = rows[0].date, last = rows[0].date;
  for (const r of rows) { if (r.date < first) first = r.date; if (r.date > last) last = r.date; }
  const groups = new Map();
  for (const r of rows) { const k = periodKey(r.date, period); groups.has(k) ? groups.get(k).push(r) : groups.set(k, [r]); }
  return periodKeys(since ?? first, until && until > last ? until : last, period).map((key) => {
    const list = groups.get(key) ?? [];
    return { key, empty: !list.length, ...totals(list), series: Object.fromEntries(groupBy(list, (r) => seriesOf(r.source)).map((g) => [g.key, g])) };
  });
}

export const daysBetween = (since, until) => Math.round((Date.parse(until) - Date.parse(since)) / 86_400_000) + 1;
/** The finest period that keeps the dashboard chart readable. */
export const chartPeriod = (days) => (days <= 92 ? 'daily' : days <= 730 ? 'weekly' : 'monthly');

export const withShare = (list) => {
  const sum = list.reduce((n, x) => n + x.total, 0);
  return list.map((x) => ({ ...x, share: sum ? x.total / sum : 0 }));
};
export const shares = (rows, key) => withShare(breakdown(rows, key));

export function projects(rows) {
  const days = new Map();
  for (const r of rows) { if (!days.has(r.project)) days.set(r.project, new Set()); days.get(r.project).add(r.date); }
  return withShare(breakdown(rows, 'project')).map((p) => {
    const d = [...days.get(p.key)].sort();
    return { ...p, days: d.length, last: d.at(-1) };
  });
}

/** Newest first. */
export const periodsWithUsage = (rows, period) => history(rows, period).reverse();

const fmt = (options) => { const f = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }); return (date) => f.format(new Date(`${date}T00:00:00Z`)); };
const long = fmt({ month: 'short', day: 'numeric', year: 'numeric' });
const longDay = fmt({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const short = fmt({ month: 'short', day: 'numeric' });
const month = fmt({ month: 'long', year: 'numeric' });
const shortMonth = fmt({ month: 'short' });
export const formatDate = long;

export function periodLabel(key, period) {
  if (period === 'all') return 'All time';
  if (period === 'monthly') return month(`${key}-01`);
  return period === 'weekly' ? `Week of ${long(key)}` : longDay(key);
}
/** Axis text; the year appears on the first tick of a new year. */
export function tickLabel(key, period, withYear) {
  const base = period === 'monthly' ? shortMonth(`${key}-01`) : short(key);
  return withYear ? `${base}${period === 'monthly' ? ' ' : ', '}${key.slice(0, 4)}` : base;
}

/** Round axis steps: 1, 2, 2.5, 5 times a power of ten. */
export function niceScale(max, count = 4) {
  if (!(max > 0)) return { max: 1, ticks: [0] };
  const raw = max / count, power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((x) => x >= raw * 0.999);
  const top = Math.ceil(max / step - 1e-9), ticks = Array.from({ length: top + 1 }, (_, i) => i * step);
  return { max: top * step, ticks };
}
export const axisTokens = (n) => formatTokens(Math.round(n)).replace(/\.0(?=[KMBT]$)/, '');
export const axisCost = (n) => (n === 0 ? '$0' : `$${n.toLocaleString('en-US', { minimumFractionDigits: n < 10 && !Number.isInteger(n) ? 2 : 0, maximumFractionDigits: n < 1 ? 3 : n < 10 ? 2 : 0 })}`);

export function formatShare(x) {
  if (x <= 0) return '0%';
  if (x < 0.001) return '<0.1%';
  // Do not round a part up to the whole.
  return x < 1 && x > 0.999 ? '>99.9%' : `${(x * 100).toFixed(1)}%`;
}
