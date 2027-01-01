// JSON and CSV exports. Pure module. Project names are included only on request.
import { filterRows, history, totals, breakdown } from './aggregate.js';
import { publicModel, SOURCES, sourceName } from './catalog.js';

export const COST_NOTE = 'costUSD is an API-equivalent estimate at published token prices. It is not subscription spending or an invoice. A null token count means the tool does not record that type. null means no price is known, or that the cost is already counted in model rows. estimatedPricing means some prices are approximate, because the exact model or its price is not known.';

/** Totals as published in JSON: unrecorded token types are null. */
export const publicTotals = ({ cost, unrecorded = [], ...t }) => ({ ...t, ...Object.fromEntries(unrecorded.map((f) => [f, null])), costUSD: cost });

export function buildExport(snapshot, { period = 'daily', filter = {}, includeProjects = false } = {}) {
  const rows = filterRows(snapshot.rows, filter);
  const { projects, ...echo } = filter; // Project names are private unless requested.
  if (filter.models) echo.models = filter.models.map(publicModel);
  if (includeProjects && projects) echo.projects = projects;
  const list = (key, name = (k) => k) => breakdown(rows, key).map(({ key: k, ...t }) => ({ name: name(k), ...publicTotals(t) }));
  const out = {
    schemaVersion: snapshot.schemaVersion, generatedAt: snapshot.generatedAt, timezone: snapshot.timezone,
    engines: snapshot.engines, period, filter: echo, costNote: COST_NOTE,
    totals: publicTotals(totals(rows)),
    history: history(rows, period).map(({ key, ...t }) => ({ period: key, ...publicTotals(t) })),
    tools: list('source', sourceName), providers: list('vendor'), models: list((r) => publicModel(r.model), (k) => k ?? 'Not attributed to a model'),
  };
  if (includeProjects) {
    out.projects = breakdown(filterRows(snapshot.projectRows, filter), 'project').map(({ key, ...t }) => ({ name: key, ...publicTotals(t) }));
    out.projectSources = snapshot.sources.filter((s) => s.projects).map((s) => s.name);
  }
  return out;
}

/** Quote per RFC 4180 and neutralize text a spreadsheet would run as a formula. */
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  let s = String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

const COLUMNS = ['date', 'tool', 'provider', 'model', 'project', 'input', 'output', 'cache_read', 'cache_write', 'other', 'total', 'cost_usd_estimate', 'cost_status'];

/** One line per day, tool, and model (and project when requested). */
export function buildCsv(snapshot, { filter = {}, includeProjects = false } = {}) {
  const columns = includeProjects ? COLUMNS : COLUMNS.filter((c) => c !== 'project');
  const lines = filterRows(includeProjects ? snapshot.projectRows : snapshot.rows, filter).map((r) => {
    const v = { date: r.date, tool: sourceName(r.source), provider: r.vendor, model: publicModel(r.model), project: r.project, input: r.input, output: r.output, cache_read: r.cacheRead, cache_write: SOURCES[r.source]?.unrecorded?.includes('cacheWrite') ? null : r.cacheWrite, other: r.other, total: r.total, cost_usd_estimate: r.cost, cost_status: r.costStatus };
    return columns.map((c) => csvCell(v[c])).join(',');
  });
  return [columns.join(','), ...lines].join('\r\n') + '\r\n';
}
