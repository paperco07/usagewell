// Provider backed by ccusage's documented JSON reports.
import { homedir } from 'node:os';
import { runCcusage, CCUSAGE_VERSION } from '../ccusage.js';
import { repairForks } from './codex-forks.js';
import { addDays } from '../aggregate.js';
import { publicModel, sourceName } from '../catalog.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function count(value, field) {
  if (!Number.isFinite(value) || value < 0 || (field !== 'cost' && !Number.isSafeInteger(value))) throw new TypeError(`Unexpected ${field}`);
  return value;
}

const FIELDS = { input: 'inputTokens', output: 'outputTokens', cacheRead: 'cacheReadTokens', cacheWrite: 'cacheCreationTokens' };
/** An absent count is taken as 0 here. entryToRows accepts that only when the totals prove it. */
const tokens = (o) => Object.fromEntries(Object.entries(FIELDS).map(([k, field]) => [k, count(o[field] ?? 0, field)]));
const sum = (t) => t.input + t.output + t.cacheRead + t.cacheWrite;

// What the engine writes when a record names no model. None of these is a real model.
const PLACEHOLDER = /^(?:\[\w+\] )?(?:(?:claude|gpt|gemini|grok|codebuff)-)?unknown$|^gemini-internal-model$/i;
export const modelName = (name) => (typeof name === 'string' && PLACEHOLDER.test(name.trim()) ? null : publicModel(name));

/**
 * Convert one ccusage period entry (one tool, one day) into normalized rows.
 * `recorded` lists the model names found in the records: name -> null, or the part of its usage for which the engine
 * assumed that name. Names not listed are assumptions and are not shown. Without `recorded`, every name is trusted.
 */
export function entryToRows(entry, date, source, { extra = {}, recorded } = {}) {
  if (!DATE.test(date)) throw new TypeError('Unexpected date');
  const models = entry.modelBreakdowns ?? [];
  const rows = models.flatMap((m) => {
    const t = tokens(m);
    // A missing cost is unavailable, not free. The same goes for unknown models, which ccusage charges at 0.
    const cost = m.cost === undefined || m.cost === null || (m.missingPricing && m.cost === 0) ? null : count(m.cost, 'cost');
    const costStatus = m.missingPricing || cost === null ? 'unpriced' : m.estimatedPricing ? 'estimated' : 'priced';
    const row = { date, source, model: modelName(m.modelName), ...t, other: 0, total: sum(t), cost, costStatus, ...extra };
    const guess = { ...row, model: null, costStatus: costStatus === 'priced' ? 'estimated' : costStatus };
    if (recorded && !recorded.has(m.modelName)) return [guess];
    const part = recorded?.get(m.modelName);
    if (!part) return [row];
    const rest = Object.fromEntries(Object.keys(FIELDS).map((k) => [k, t[k] - part[k]]));
    if (cost === null || part.cost > cost || Object.values(rest).some((n) => n < 0)) return [guess];
    return [{ ...row, ...rest, total: sum(rest), cost: cost - part.cost }, { ...guess, ...part, total: sum(part) }];
  });

  const all = tokens(entry);
  const missing = Object.fromEntries(Object.keys(FIELDS).map((k) => [k, all[k] - rows.reduce((n, r) => n + r[k], 0)]));
  const other = count(entry.totalTokens, 'totalTokens') - sum(all);
  if (other < 0 || Object.values(missing).some((n) => n < 0)) throw new TypeError('Inconsistent totals');
  // An absent count is really 0 only if nothing is unaccounted for. Otherwise it is unknown and must not look like a recorded 0.
  for (const [k, field] of Object.entries(FIELDS)) {
    if ((other > 0 && (entry[field] ?? null) === null) || (missing[k] > 0 && models.some((m) => (m[field] ?? null) === null))) throw new TypeError(`Missing ${field}`);
  }
  const blank = { date, source, model: null, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, other: 0, cost: null, ...extra };

  // Records without a model name. ccusage counts them but cannot price them.
  if (sum(missing) > 0) rows.push({ ...blank, ...missing, total: sum(missing), costStatus: 'unpriced' });
  // Tokens outside every category, such as Gemini reasoning. ccusage prices them inside the model costs.
  if (other > 0) {
    if (rows.length === 1 && rows[0].model !== null) { rows[0].other += other; rows[0].total += other; }
    else rows.push({ ...blank, other, total: other, costStatus: rows.length > 0 && rows.every((r) => r.costStatus !== 'unpriced') ? 'included' : 'unpriced' });
  }
  if (!rows.every((r) => Number.isSafeInteger(r.total))) throw new TypeError('Unexpected total');
  return rows;
}

// Where user folders live, as Claude Code encodes them. The name after it may identify a person.
// Covers Windows, macOS, Linux, WSL, Git Bash, and network folders (two dashes, then server and share name).
const USER_FOLDER = /^(?:[a-z]--(?:windows-old-)?(?:users|profiles|documents-and-settings)|(?:-mnt|-cygdrive)?-[a-z]-users|(?:-var|-usr|-export)?-home|(?:-volumes-.+?)?-users|(?:-run)?-media|--wsl.*?-home|--[^-]+-homes?|--.+?-users)-[^-]+(?:-|$)/i;

/** Claude stores projects as encoded folder names. Drop the home-folder prefix, which contains the username. */
export function projectLabel(encoded, home = homedir()) {
  encoded = encoded.split(/[\\/]/).filter(Boolean).at(-1) ?? '~'; // Never a real path.
  const prefix = home.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
  const lower = encoded.toLowerCase();
  if (lower === prefix) return '~';
  const rest = lower.startsWith(`${prefix}-`) ? encoded.slice(prefix.length + 1) : encoded.replace(USER_FOLDER, '');
  return (rest === encoded ? rest : rest.replace(/^-+/, '')) || '~';
}

// The only names ccusage assumes: "gpt-5" when none was recorded, and for "codex-auto-review" the newest of these.
// Check parser/model.rs of its Codex adapter when updating ccusage.
const REVIEW_MODELS = [['2026-07-30', 'gpt-5.6-luna'], ['2026-03-05', 'gpt-5.4'], ['2026-02-05', 'gpt-5.3-codex'], ['2025-12-11', 'gpt-5.2-codex'],
  ['2025-11-13', 'gpt-5.1-codex'], ['2025-09-15', 'gpt-5-codex']];
/**
 * ccusage also marks a recorded name when Codex compacts a conversation, because that line has no name of its own.
 * So a mark counts only on a name that could be assumed then. ccusage goes by UTC, which can be a day off from ours.
 */
const assumable = (name, date) => name === 'gpt-5' || [-1, 0, 1].some((n) => REVIEW_MODELS.find(([since]) => since <= addDays(date, n))?.[1] === name);
const isRecorded = (name, m, date) => m.isFallback === false || (m.isFallback === true && !assumable(name, date));

const MAX_LOOKUPS = 60; // Newest days first. Each one is a short engine run.

/**
 * Codex records can lack a model, or name an internal one ("codex-auto-review"). ccusage then assumes a public model.
 * Returns day -> name -> null when every record names that model, or the assumed part when only some do.
 * The daily report has one mark per day and model, so a marked day is looked up by session. Whatever stays unclear is left out.
 */
async function recordedModels(days, run) {
  const result = new Map(), marked = [];
  for (const day of Array.isArray(days) ? days : []) {
    const models = Object.entries(day?.models ?? {});
    if (!DATE.test(day?.date) || Number.isNaN(Date.parse(day.date)) || models.some(([, m]) => !m)) continue; // damaged, so its names stay hidden
    result.set(day.date, new Map(models.filter(([name, m]) => isRecorded(name, m, day.date)).map(([name]) => [name, null])));
    if (models.some(([name, m]) => !isRecorded(name, m, day.date))) marked.push(day);
  }
  const queue = marked.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, MAX_LOOKUPS);
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let day; (day = queue.shift());) {
      try {
        const { json } = await run(['codex', 'session', '--since', day.date, '--until', day.date]);
        for (const [name, m] of Object.entries(day.models)) {
          if (isRecorded(name, m, day.date)) continue;
          const part = assumedPart(name, m, json.sessions);
          if (part) result.get(day.date).set(name, part);
        }
      } catch { /* The names of that day stay hidden. */ }
    }
  }));
  return result;
}

/** Usage of the sessions that lack the model, or null when the rest cannot be told apart with certainty. */
function assumedPart(name, day, sessions) {
  const using = sessions.filter((s) => Object.hasOwn(s.models, name)), assumed = using.filter((s) => s.models[name].isFallback !== false);
  const add = (list) => Object.fromEntries(Object.entries(FIELDS).map(([k, field]) => [k, list.reduce((n, s) => n + s.models[name][field], 0)]));
  const all = add(using), part = add(assumed);
  if (!Object.entries(FIELDS).every(([k, field]) => all[k] === day[field]) || sum(part) === sum(all)) return null;
  // Sessions have one cost for all their models.
  if (!assumed.length || assumed.some((s) => Object.keys(s.models).length !== 1 || !Number.isFinite(s.costUSD))) return null;
  return { ...part, cost: assumed.reduce((n, s) => n + s.costUSD, 0) };
}

/** Run a conversion for one tool and day. Damaged numbers there must not hide everything else. */
function guarded(warnings, damaged, source, date, convert) {
  try { return convert(); } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    damaged.add(source);
    warnings.push(`${sourceName(source)}: usage on ${DATE.test(date) ? date : 'an unknown date'} was left out because its records contain missing or impossible values`);
    return [];
  }
}

const FORK_WARNING = /parent rollout for \d+ forked session/;

export const ccusageProvider = {
  id: 'ccusage',
  name: 'ccusage',
  version: CCUSAGE_VERSION,
  // Explicit, so naming a new source in catalog.js never makes this provider claim it.
  sources: ['claude', 'codex', 'gemini', 'opencode', 'amp', 'droid', 'codebuff', 'cline', 'hermes', 'pi', 'goose', 'openclaw',
    'kilo', 'kimi', 'qwen', 'copilot', 'antigravity', 'grok', 'zcode', 'dsh'],

  async collect({ env, timezone, run = runCcusage, onStep = () => {} }) {
    onStep('check');
    const options = { env, timezone, onStart: () => onStep('read') };
    const projectReport = Promise.allSettled([run(['claude', 'daily', '--instances'], options)]);
    const beginCodex = async () => { await projectReport; onStep('codex'); }; // So that reading is really over when the next step is shown.
    // Everything about Codex must come from the same records, including the check for assumed models.
    const read = async (options) => {
      const [unified, codex] = await Promise.allSettled([
        run(['daily', '--by-agent'], options),
        run(['codex', 'daily'], options), // marks the model names ccusage assumed
      ]);
      if (unified.status === 'rejected') throw unified.reason;
      if (!Array.isArray(unified.value.json?.daily)) throw new TypeError('Unexpected ccusage report format');
      const recorded = codex.status === 'fulfilled' ? await recordedModels(codex.value.json?.daily, async (args) => { await beginCodex(); return run(args, options); }) : new Map();
      return { unified: unified.value, codex, recorded };
    };
    let report = await read(options), forkWarning = [];
    if (report.unified.warnings.some((w) => FORK_WARNING.test(w))) {
      await beginCodex();
      const { result, uncertain } = await repairForks(env, (env) => read({ ...options, env }));
      report = result ?? report;
      if (uncertain) forkWarning = ['Codex: some forked sessions have no original record on this computer. Usage copied into them may be counted twice, so the Codex total may be too high'];
    }
    const { unified, codex, recorded } = report, [projects] = await projectReport;
    const damaged = new Set(), warnings = [...unified.warnings.filter((w) => !FORK_WARNING.test(w)), ...forkWarning];
    // The engine names the tool when it skips records itself: "claude: skipped 1 record in ...".
    warnings.forEach((w, i) => {
      const [, id, rest] = /^([a-z]+): (.*)$/is.exec(w) ?? [];
      if (!ccusageProvider.sources.includes(id?.toLowerCase())) return;
      if (/^skipped \d/i.test(rest)) damaged.add(id.toLowerCase());
      warnings[i] = `${sourceName(id.toLowerCase())}: ${rest}`;
    });
    if (codex.status === 'rejected' && unified.json.daily.some((day) => day.agents.some((a) => a.agent === 'codex'))) {
      warnings.push('Codex: model names are not shown, because it could not be checked which of them were guessed');
    }
    const rows = unified.json.daily.flatMap((day) => day.agents.flatMap((a) => guarded(warnings, damaged, a.agent, day.period,
      () => entryToRows(a, day.period, a.agent, { recorded: a.agent === 'codex' ? recorded.get(day.period) ?? new Map() : undefined }))));
    const result = { rows, projectRows: [], projectSources: [], warnings, damagedSources: [...damaged] };
    if (projects.status === 'fulfilled') {
      const home = env.USERPROFILE || env.HOME || homedir();
      result.projectSources = ['claude'];
      // The same damaged day was already reported above.
      result.projectRows = Object.entries(projects.value.json?.projects ?? {}).flatMap(([key, days]) =>
        days.flatMap((d) => guarded([], new Set(), 'claude', d.date, () => entryToRows(d, d.date, 'claude', { extra: { project: projectLabel(key, home) } }))));
    } else {
      warnings.push(`Project statistics are unavailable: ${projects.reason.message}`);
    }
    return result;
  },
};
