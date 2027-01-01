// Collects every provider into one validated, normalized snapshot. See docs/PROVIDERS.md for the format.
import { PROVIDERS } from './providers/index.js';
import { engineEnv } from './env.js';
import { publicModel, SOURCES, sourceName, vendorOf } from './catalog.js';

export const SCHEMA_VERSION = 1;
const NUMERIC = ['input', 'output', 'cacheRead', 'cacheWrite', 'other', 'total'];
const STATUSES = new Set(['priced', 'estimated', 'unpriced', 'included']);

const realDate = (d) => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(d);
};

// Clocks can be wrong and files damaged. AI coding tools did not exist before this, and nothing is recorded in the future.
const EARLIEST = '2000-01-01';
/** Today in the chosen time zone, plus a day of tolerance. */
const latestDate = (today) => new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export function validateRow(row, allowed, { project = false } = {}) {
  if (!allowed.has(row.source)) throw new TypeError(`Provider returned undeclared source "${row.source}"`);
  if (!realDate(row.date)) throw new TypeError('Row date must be a real YYYY-MM-DD date');
  if (project && (typeof row.project !== 'string' || !row.project)) throw new TypeError('Project row needs a project name');
  if (project && /[\\/]/.test(row.project)) throw new TypeError('Project name must not be a path');
  if (!project && row.project !== undefined) throw new TypeError('Only project rows may carry a project name');
  if (row.model !== null && typeof row.model !== 'string') throw new TypeError('Row model must be a string or null');
  if (publicModel(row.model) !== row.model) throw new TypeError('Row model may contain private information; pass it through publicModel first');
  for (const k of NUMERIC) if (!Number.isSafeInteger(row[k]) || row[k] < 0) throw new TypeError(`Row ${k} must be a non-negative integer`);
  if (row.input + row.output + row.cacheRead + row.cacheWrite + row.other !== row.total) throw new TypeError('Row total does not match its parts');
  if (row.cost !== null && !(Number.isFinite(row.cost) && row.cost >= 0)) throw new TypeError('Row cost must be null or non-negative');
  if (row.costStatus === 'unpriced' && row.cost === 0 && row.total > 0) throw new TypeError('Unknown price must be reported as null, not 0');
  if (row.cost === null && ['priced', 'estimated'].includes(row.costStatus)) throw new TypeError('Row without a cost must be unpriced or included');
  if (row.costStatus === 'included' && row.cost !== null) throw new TypeError('Row cost must be null when costStatus is included');
  if (!STATUSES.has(row.costStatus)) throw new TypeError('Row costStatus is invalid');
}

/** `onStep` hears each step once, when it begins: check, read, codex (only if needed), prepare. */
export async function collectSnapshot({ env: baseEnv = process.env, timezone = Intl.DateTimeFormat().resolvedOptions().timeZone, providers = PROVIDERS, now = new Date(), onStep = () => {} } = {}) {
  const { env, customHome } = engineEnv(baseEnv);
  const owner = new Map();
  for (const p of providers) for (const s of p.sources) {
    if (owner.has(s)) throw new Error(`Source "${s}" is claimed by both ${owner.get(s)} and ${p.id}; usage would be counted twice`);
    owner.set(s, p.id);
  }

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now), latest = latestDate(today);
  const rows = [], projectRows = [], warnings = [], damaged = new Set(), failed = new Map(), projectSources = new Set();
  const begun = new Set(), step = (id) => { if (!begun.has(id)) { begun.add(id); try { onStep(id); } catch { /* Only for display. It must not affect the read. */ } } };
  const settled = await Promise.allSettled(providers.map(async (p) => {
    const r = await p.collect({ env, timezone, onStep: step });
    step('prepare');
    const allowed = new Set(p.sources);
    // Newer ccusage versions may add tools; accept only sources this provider declares.
    const own = r.rows.filter((row) => allowed.has(row.source));
    if (own.length !== r.rows.length) r.warnings.push(`${p.name} reported an unrecognized tool, which was skipped`);
    for (const row of own) validateRow(row, allowed);
    for (const row of r.projectRows) validateRow(row, allowed, { project: true });
    return { ...r, rows: own };
  }));
  settled.forEach((s, i) => {
    if (s.status === 'rejected') {
      for (const id of providers[i].sources) failed.set(id, s.reason.message);
      return;
    }
    const plausible = (r) => r.date >= EARLIEST && r.date <= latest;
    rows.push(...s.value.rows.filter(plausible));
    projectRows.push(...s.value.projectRows.filter(plausible));
    warnings.push(...s.value.warnings);
    s.value.damagedSources?.forEach((x) => damaged.add(x));
    for (const id of new Set(s.value.rows.filter((r) => !plausible(r)).map((r) => r.source))) {
      damaged.add(id);
      warnings.push(`${sourceName(id)}: usage with an impossible date was left out`);
    }
    s.value.projectSources.forEach((x) => projectSources.add(x));
  });
  if (providers.length && failed.size === owner.size) throw settled.find((s) => s.status === 'rejected').reason;

  // A tool whose records were all left out must not look like a tool without records.
  for (const id of damaged) if (!rows.some((r) => r.source === id)) failed.set(id, 'Its records are damaged and could not be used.');

  const withVendor = (r) => ({ ...r, vendor: vendorOf(r.model) });
  const active = new Set(rows.map((r) => r.source));
  const sources = [...owner.keys()].map((id) => ({
    id, name: sourceName(id), primary: Boolean(SOURCES[id]?.primary),
    status: failed.has(id) ? 'error' : active.has(id) ? 'active' : 'no-data',
    message: failed.get(id) ?? null,
    projects: projectSources.has(id),
  }));
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: now.toISOString(),
    today,
    timezone,
    customHome, // true when USAGEWELL_DATA_HOME replaces the real home folder
    engines: providers.map((p) => ({ id: p.id, name: p.name, version: p.version })),
    sources,
    rows: rows.map(withVendor),
    projectRows: projectRows.map(withVendor),
    warnings,
  };
}
