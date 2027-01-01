// Command implementations. Returns an exit code: 0 success, 1 failure, 2 incorrect usage.
import { BRAND } from '../core/brand.js';
import { activity, addDays, breakdown, filterRows, history, periodKey, rangeDates, totals } from '../core/aggregate.js';
import { publicModel, sourceName, UNKNOWN_MODEL } from '../core/catalog.js';
import { redactHome } from '../core/ccusage.js';
import { buildCsv, buildExport, COST_NOTE, publicTotals as exportTotals } from '../core/export.js';
import { formatField, formatInt, formatTokens } from '../core/format.js';
import { collectSnapshot } from '../core/snapshot.js';
import { closest, parse, UsageError } from './args.js';
import { helpText } from './help.js';
import { checkOutput, OutputError, writeOutput } from './output.js';
import { clean, cleanLines, costText, isIncluded, palette, table, terminalWidth, toJson, usageColumns, useColor, wrapText } from './render.js';

const RANGE_NAMES = { today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', '365d': 'Last 365 days', all: 'All time' };
const HISTORY = { daily: ['Daily usage', 'Day'], weekly: ['Weekly usage', 'Week of'], monthly: ['Monthly usage', 'Month'], all: ['All-time usage', 'Period'] };
const BREAKDOWNS = {
  models: { field: 'model', label: 'Model', name: (k) => k ?? 'Not attributed to a model' },
  providers: { field: 'vendor', label: 'Provider', name: (k) => k },
  tools: { field: 'source', label: 'Tool', name: sourceName },
};
const count = (n, word) => `${formatInt(n)} ${word}${n === 1 ? '' : 's'}`;
const publicTotals = ({ key, label, ...t }) => exportTotals(t);
const named = (groups) => groups.map((g) => ({ name: g.key, ...publicTotals(g) }));
const namedTools = (groups) => groups.map((g) => ({ id: g.key, name: sourceName(g.key), ...publicTotals(g) }));

export async function run(argv, { env = process.env, stdout = process.stdout, stderr = process.stderr, collect = collectSnapshot, loadCards = () => import('../cards/index.js') } = {}) {
  const warn = (message) => stderr.write(`Warning: ${cleanLines(message)}\n`);
  try {
    const request = parse(argv);
    if (request.command === 'version') { stdout.write(`${BRAND.cli} ${BRAND.version}\n`); return 0; }
    if (request.command === 'help') { stdout.write(helpText(request.topic)); return 0; }
    const ctx = {
      request, warn, loadCards, width: terminalWidth(env, stdout), style: palette(useColor(request.color, env, stdout)),
      print: (text) => stdout.write(text),
      json: (value) => stdout.write(toJson(value)),
      snapshot: async () => {
        const snapshot = await collect({ env });
        if (snapshot.customHome) warn('USAGEWELL_DATA_HOME is set, so these figures come from that folder, not your own home folder.');
        for (const w of new Set(snapshot.warnings)) warn(w);
        const failed = snapshot.sources.filter((s) => s.status === 'error');
        for (const message of new Set(failed.map((s) => s.message))) {
          warn(`Could not read ${failed.filter((s) => s.message === message).map((s) => s.name).join(', ')}: ${message}`);
        }
        return snapshot;
      },
    };
    const command = { card, sources, export: exportData }[request.command] ?? report;
    await command(ctx);
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      stderr.write(`Error: ${cleanLines(error.message)}\nRun "${BRAND.cli} help" for commands and options.\n`);
      return 2;
    }
    // The user typed the path in an OutputError; anything else may contain the home folder.
    const message = error instanceof OutputError ? error.message : redactHome(error?.message || 'Something went wrong.');
    stderr.write(`Error: ${cleanLines(message)}\n`);
    return 1;
  }
}

/** Resolve dates and model names against the snapshot. */
function selection({ request, warn }, snapshot) {
  const dates = request.range === 'custom' ? { since: request.since, until: request.until } : rangeDates(request.range, snapshot.today);
  const scope = { ...dates, sources: request.tools };
  if (!request.models) return scope;
  const known = [...new Set(snapshot.rows.map((r) => r.model).filter(Boolean))];
  const models = request.models.flatMap((typed) => {
    const given = publicModel(typed) ?? UNKNOWN_MODEL; // It is repeated in the output, and could be a file path.
    const found = known.filter((m) => m.toLowerCase() === given.toLowerCase());
    if (found.length) return found;
    const guess = closest(given, known);
    warn(`No recorded usage for model "${given}".${guess ? ` Did you mean "${guess}"?` : ''}`);
    return [given];
  });
  const lost = totals(filterRows(snapshot.rows, scope).filter((r) => r.model === null)).total;
  if (lost) warn(`--model leaves out ${count(lost, 'token')} from this period that could not be attributed to any model.`);
  return { ...scope, models };
}

function rangeLabel({ range }, { since, until }) {
  const dates = since && until ? (since === until ? since : `${since} to ${until}`) : since ? `Since ${since}` : until ? `Until ${until}` : '';
  if (range === 'custom') return dates;
  return dates ? `${RANGE_NAMES[range]} (${dates})` : RANGE_NAMES[range];
}

/** What is being shown: dates, plus any filters. Model names are untrusted. */
function scopeLabel(request, filter) {
  return clean([rangeLabel(request, filter), filter.sources?.map(sourceName).join(', '), filter.models?.join(', ')].filter(Boolean).join(' | '));
}

const heading = (ctx, title, detail) => `${ctx.style.bold(title)}\n${ctx.style.dim(wrapText(detail, ctx.width))}\n\n`;

function notes(ctx, t, { hidden = [], extra = [] } = {}) {
  const out = ['Est. cost is an API-equivalent estimate at published token prices, not subscription spending.'];
  if (t.unpricedTokens > 0) out.push(`No price is known for ${count(t.unpricedTokens, 'token')}, so the cost leaves ${t.unpricedTokens === 1 ? 'it' : 'them'} out.`);
  if (t.estimatedPricing) out.push('Some prices are approximate, because the exact model or its price is not known.');
  if (t.other > 0 && !hidden.includes('Other')) out.push('Other is tokens a tool reports without a category, mostly reasoning.');
  out.push(...extra);
  if (hidden.length) out.push(`Hidden at this width: ${hidden.join(', ')}. Widen the terminal or use --json.`);
  return `${out.map((n) => ctx.style.dim(wrapText(n, ctx.width))).join('\n')}\n`;
}

function emptyState(ctx, snapshot, filter) {
  const matching = filterRows(snapshot.rows, { sources: filter.sources, models: filter.models });
  const what = filter.sources ? ` for ${filter.sources.map(sourceName).join(', ')}` : '';
  let message;
  const broken = snapshot.sources.filter((s) => s.status === 'error').map((s) => s.name);
  if (!snapshot.rows.length && broken.length) {
    message = `No usage could be read. Records for ${broken.join(', ')} could not be used, and no other tool has usage. Nothing was changed.`;
  } else if (!snapshot.rows.length && snapshot.warnings.length) {
    message = `No usage could be read, and some records had problems. "${BRAND.cli} sources" shows what was checked.`;
  } else if (!snapshot.rows.length) {
    message = `No usage records found on this computer. Use a supported tool such as Claude Code, Codex, Gemini CLI, or OpenCode, then run this again. "${BRAND.cli} sources" shows what was checked.`;
  } else if (!matching.length) {
    message = `No matching usage found${what}. "${BRAND.cli} tools --range all" and "${BRAND.cli} models --range all" list what is recorded.`;
  } else {
    const last = matching.reduce((d, r) => (r.date > d ? r.date : d), '');
    message = `No usage in this period${what}. The most recent usage was on ${last}. Try --range all.`;
  }
  return `${wrapText(message, ctx.width)}\n`;
}

/** Breakdown rows with safe labels. */
const grouped = (rows, field, name) => breakdown(rows, field).map((g) => ({ ...g, label: clean(name(g.key)) || '(unnamed)' }));
const unattributedNote = (groups) => (groups.some(isIncluded) ? ['A cost of "-" means it is already included in the other rows.'] : []);

function showUsage(ctx, title, columnName, groups, total, filter, { share, extra } = {}) {
  const { text, hidden } = table(usageColumns(columnName, groups, { share }), groups, {
    width: ctx.width, style: ctx.style, footer: groups.length > 1 ? { ...total, label: 'Total', isTotal: true } : null,
  });
  ctx.print(`${heading(ctx, title, scopeLabel(ctx.request, filter))}${text}\n\n${notes(ctx, total, { hidden, extra })}`);
}

async function report(ctx) {
  const { request } = ctx, { command } = request;
  const snapshot = await ctx.snapshot();
  const filter = selection(ctx, snapshot);
  const rows = filterRows(snapshot.rows, filter);
  const total = totals(rows);
  const base = {
    command, generatedAt: snapshot.generatedAt, timezone: snapshot.timezone, customHome: snapshot.customHome,
    range: { name: request.range, since: filter.since ?? null, until: filter.until ?? null },
    filter: { tools: filter.sources ?? null, models: filter.models ?? null }, costNote: COST_NOTE,
  };
  if (command === 'projects') return projects(ctx, { snapshot, filter, rows, base });
  if (command === 'summary') return summary(ctx, { snapshot, filter, rows, total, base });

  if (Object.hasOwn(BREAKDOWNS, command)) {
    const { field, label, name } = BREAKDOWNS[command];
    const groups = grouped(rows, field, name);
    if (request.json) return ctx.json({ ...base, totals: publicTotals(total), [command]: (command === 'tools' ? namedTools : named)(groups) });
    if (!rows.length) return ctx.print(emptyState(ctx, snapshot, filter));
    return showUsage(ctx, `Usage by ${label.toLowerCase()}`, label, groups, total, filter, { share: true, extra: unattributedNote(groups) });
  }

  const groups = history(rows, command);
  if (request.json) return ctx.json({ ...base, period: command, totals: publicTotals(total), history: groups.map((g) => ({ period: g.key, ...publicTotals(g) })) });
  if (!rows.length) return ctx.print(emptyState(ctx, snapshot, filter));
  const extra = [];
  if (command === 'weekly' || command === 'monthly') {
    const joined = (a, b) => periodKey(a, command) === periodKey(b, command);
    const cut = (filter.since && joined(filter.since, addDays(filter.since, -1)))
      || (filter.until && filter.until < snapshot.today && joined(filter.until, addDays(filter.until, 1)));
    if (cut) extra.push(`The chosen dates start or end inside a ${command === 'weekly' ? 'week' : 'month'}, so the first or last row can be partial.`);
  }
  if (command === 'all') {
    const { firstDay, lastDay } = activity(rows, snapshot.today);
    if (firstDay) extra.push(`Records cover ${firstDay} to ${lastDay}.`);
  }
  showUsage(ctx, ...HISTORY[command], groups.map((g) => ({ ...g, label: g.key === 'all' ? 'All time' : g.key })), total, filter, { extra });
}

function summary(ctx, { snapshot, filter, rows, total, base }) {
  const { request, print, style, width } = ctx;
  // Streaks look past the chosen range, otherwise a 30-day range would cap them at 30.
  const ever = activity(filterRows(snapshot.rows, { sources: filter.sources, models: filter.models }), snapshot.today);
  const { activeDays, firstDay, lastDay, peakDay } = activity(rows, snapshot.today);
  const models = grouped(rows, 'model', BREAKDOWNS.models.name), tools = grouped(rows, 'source', sourceName);
  if (request.json) {
    return ctx.json({
      ...base, totals: publicTotals(total), models: named(models), tools: namedTools(tools),
      activity: { activeDays, firstDay, lastDay, peakDay, allTimeCurrentStreak: ever.currentStreak, allTimeLongestStreak: ever.longestStreak },
    });
  }
  if (!rows.length) return print(emptyState(ctx, snapshot, filter));

  const facts = (list) => {
    const left = Math.max(...list.map(([k]) => k.length)), right = Math.max(...list.map(([, v]) => v.length));
    return list.map(([k, v, strong]) => { const s = `${k.padEnd(left)}  ${v.padStart(right)}`; return strong ? style.bold(s) : s; }).join('\n');
  };
  const top = (groups, name) => table(
    usageColumns(name, groups, { share: true }).filter((c) => [name, 'Total', 'Share', 'Est. cost'].includes(c.name)),
    groups.slice(0, 5), { width, style },
  ).text;
  const section = (title, body) => `${style.accent(title)}\n${body}\n\n`;
  print(heading(ctx, `${BRAND.name} summary`, scopeLabel(request, filter))
    + section('Tokens', facts([
      ['Input', formatField(total, 'input')], ['Output', formatField(total, 'output')], ['Cache read', formatField(total, 'cacheRead')], ['Cache write', formatField(total, 'cacheWrite')],
      ...(total.other > 0 ? [['Other', formatInt(total.other)]] : []), ['Total', formatInt(total.total), true], ['Est. cost', costText(total), true],
    ]))
    + section(models.length > 5 ? `Top models (5 of ${models.length})` : 'Models', top(models, 'Model'))
    + section(tools.length > 5 ? `Top tools (5 of ${tools.length})` : 'Tools', top(tools, 'Tool'))
    + section('Activity', [
      `Active days     ${formatInt(activeDays)}`, ...(peakDay ? [`Busiest day     ${peakDay.date} (${formatTokens(peakDay.total)} tokens)`] : []),
      `Current streak  ${count(ever.currentStreak, 'day')}`, `Longest streak  ${count(ever.longestStreak, 'day')} (all time)`,
    ].join('\n'))
    + notes(ctx, total, { extra: unattributedNote(models.slice(0, 5)) }));
}

function projects(ctx, { snapshot, filter, rows, base }) {
  const supported = snapshot.sources.filter((s) => s.projects).map((s) => s.id);
  const wanted = filter.sources ?? [...new Set([...rows.map((r) => r.source), ...supported])];
  const missing = wanted.filter((id) => !supported.includes(id)).map(sourceName);
  const available = wanted.some((id) => supported.includes(id));
  const projectRows = filterRows(snapshot.projectRows, filter);
  const groups = grouped(projectRows, 'project', (k) => k);
  const total = totals(projectRows);
  if (ctx.request.json) {
    return ctx.json({ ...base, projectSources: supported.map(sourceName), unavailableFor: missing, totals: available ? publicTotals(total) : null, projects: available ? named(groups) : null });
  }
  const gap = missing.length ? `Project statistics are unavailable for ${missing.join(', ')}. Only Claude Code usage can be split by project.` : '';
  if (projectRows.length) return showUsage(ctx, 'Usage by project', 'Project', groups, total, filter, { share: true, extra: ['Names come from Claude Code project folders.', ...(gap ? [gap] : [])] });
  if (!rows.length) return ctx.print(emptyState(ctx, snapshot, filter));
  ctx.print(`${wrapText(available ? `No Claude Code usage in this period. ${gap}` : gap, ctx.width)}\n`);
}

async function sources(ctx) {
  const { request, style, width } = ctx;
  const snapshot = await ctx.snapshot();
  const list = snapshot.sources.filter((s) => s.primary || s.status !== 'no-data').map((s) => {
    const rows = filterRows(snapshot.rows, { sources: [s.id] });
    const { firstDay, lastDay } = activity(rows, snapshot.today);
    return { ...s, firstDay, lastDay, totalTokens: s.status === 'active' ? totals(rows).total : null };
  });
  const privacy = 'Records are read on this computer and not changed. Nothing is uploaded.';
  if (request.json) {
    return ctx.json({ command: 'sources', generatedAt: snapshot.generatedAt, timezone: snapshot.timezone, customHome: snapshot.customHome, engines: snapshot.engines, privacy, sources: list });
  }
  const status = { active: 'Found', 'no-data': 'No records found', error: 'Could not be read' };
  const { text } = table([
    { name: 'Tool', left: true, full: (s) => s.name }, { name: 'Status', left: true, full: (s) => status[s.status] },
    { name: 'First day', left: true, full: (s) => s.firstDay ?? '-', drop: 2 }, { name: 'Last day', left: true, full: (s) => s.lastDay ?? '-', drop: 3 },
    { name: 'Total tokens', full: (s) => (s.totalTokens === null ? '-' : formatInt(s.totalTokens)) },
    { name: 'Projects', left: true, full: (s) => (s.projects ? 'Yes' : 'Unavailable'), drop: 1 },
  ], list, { width, style });
  ctx.print(`${heading(ctx, 'Data sources', 'All time')}${text}\n\n${[
    `${snapshot.sources.filter((s) => !s.primary).length} other tools are also checked and appear here when they have records.`,
    `Data engine: ${snapshot.engines.map((e) => `${e.name} ${e.version}`).join(', ')}.`,
    privacy,
  ].map((n) => style.dim(wrapText(n, width))).join('\n')}\n`);
}

async function save(ctx, text) {
  const { output, force } = ctx.request;
  if (!output) return ctx.print(text);
  await writeOutput(output, text, force);
  ctx.print(`Saved ${clean(output)}\n`);
}

async function exportData(ctx) {
  const { request, warn } = ctx;
  const { format, period, includeProjects } = request;
  if (request.output) await checkOutput(request.output, request.force);
  const snapshot = await ctx.snapshot();
  const filter = selection(ctx, snapshot);
  const used = filterRows(snapshot.rows, filter);
  if (!used.length) warn('No usage matches, so the export has no rows.');
  if (includeProjects) {
    const supported = snapshot.sources.filter((s) => s.projects).map((s) => s.id);
    if (!supported.length) throw new OutputError('Project statistics could not be read, so nothing was exported. Try again without --include-projects.');
    const missing = [...new Set(used.map((r) => r.source))].filter((id) => !supported.includes(id)).map(sourceName).join(', ');
    if (missing) warn(format === 'csv' ? `Only Claude Code usage can be split by project, so this CSV leaves out all usage from ${missing}.` : `Only Claude Code usage can be split by project, so the projects list leaves out ${missing}.`);
  }
  await save(ctx, format === 'csv'
    ? buildCsv(snapshot, { filter, includeProjects }).replace(/[^\P{Cc}\r\n]/gu, '')
    : toJson(buildExport(snapshot, { period, filter, includeProjects })));
}

async function card(ctx) {
  const { request, style, warn } = ctx;
  const cards = await ctx.loadCards();
  if (request.list) {
    const items = (map) => Object.entries(map).map(([id, v]) => ({ id, name: v?.name ?? id }));
    const lists = { themes: items(cards.THEMES), layouts: items(cards.LAYOUTS), stats: items(cards.STATS) };
    if (request.json) return ctx.json(lists);
    const left = Math.max(...Object.values(lists).flat().map((x) => x.id.length));
    return ctx.print(`${[['Themes', lists.themes], ['Layouts', lists.layouts], ['Statistics', lists.stats]]
      .map(([title, group]) => `${style.bold(title)}\n${group.map((x) => `  ${x.id.padEnd(left)}  ${x.name}`).join('\n')}`).join('\n\n')}\n`);
  }
  let options;
  try { options = cards.normalizeOptions(request.card); } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message, { cause: error });
    throw error;
  }
  if (request.output) await checkOutput(request.output, request.force);
  const snapshot = await ctx.snapshot();
  const rows = filterRows(snapshot.rows, { ...rangeDates(options.range, snapshot.today), sources: options.sources });
  if (!rows.length) warn('No usage matches, so the card has no activity to show.');
  await save(ctx, cards.renderCard(cards.buildCardData(snapshot, options), options));
}
