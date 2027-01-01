// Turns command-line arguments into a validated request. Throws UsageError for anything the user should fix.
import { parseArgs } from 'node:util';
import { BRAND } from '../core/brand.js';
import { PERIODS, RANGES, addDays } from '../core/aggregate.js';
import { SOURCES } from '../core/catalog.js';

export class UsageError extends Error {}

const text = { type: 'string' }, list = { type: 'string', multiple: true }, flag = { type: 'boolean' };
const OPTIONS = {
  help: { ...flag, short: 'h' }, version: { ...flag, short: 'v' }, 'no-color': flag, json: flag,
  range: text, since: text, until: text, tool: list, model: list,
  format: text, output: { ...text, short: 'o' }, force: flag, period: text, 'include-projects': flag,
  list: flag, theme: text, layout: text, stats: list, title: text, color: list,
  'hide-border': flag, 'hide-branding': flag, 'hide-date': flag,
};
const GLOBAL = ['help', 'version', 'no-color'];
const FILTERS = ['range', 'since', 'until', 'tool', 'model'];
const REPORT = [...FILTERS, 'json'];

// range is the default when no dates are given.
export const COMMANDS = {
  summary: { options: REPORT, range: '30d' },
  daily: { options: REPORT, range: '30d' },
  weekly: { options: REPORT, range: 'all' },
  monthly: { options: REPORT, range: 'all' },
  all: { options: ['tool', 'model', 'json'], range: 'all' },
  models: { options: REPORT, range: '30d' },
  providers: { options: REPORT, range: '30d' },
  tools: { options: REPORT, range: '30d' },
  projects: { options: REPORT, range: '30d' },
  sources: { options: ['json'] },
  export: { options: [...FILTERS, 'format', 'output', 'force', 'period', 'include-projects'], range: 'all' },
  card: { options: ['range', 'tool', 'output', 'force', 'list', 'json', 'theme', 'layout', 'stats', 'title', 'color', 'hide-border', 'hide-branding', 'hide-date'] },
  help: { options: [] },
};

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Closest candidate to a mistyped word, or undefined when nothing is close. */
export function closest(word, candidates) {
  const w = word.toLowerCase();
  if (!w || w.length > 100) return undefined;
  const [best] = candidates.map((c) => {
    const x = c.toLowerCase();
    return { c, d: w.length > 2 && (x.startsWith(w) || w.startsWith(x)) ? 0 : distance(w, x) };
  }).sort((a, b) => a.d - b.d);
  return best && best.d <= Math.max(1, Math.floor(w.length / 3)) ? best.c : undefined;
}
const didYouMean = (s) => (s ? ` Did you mean "${s}"?` : '');

const split = (values) => values?.flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);

function parseList(values, name) {
  const items = split(values);
  if (items && !items.length) throw new UsageError(`--${name} needs a value.`);
  return items && [...new Set(items)];
}

function parseTools(values) {
  const ids = Object.keys(SOURCES);
  const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const tools = parseList(values, 'tool')?.map((given) => {
    const id = given.toLowerCase();
    if (Object.hasOwn(SOURCES, id)) return id;
    const guess = ids.find((k) => squash(SOURCES[k].name) === squash(given)) ?? closest(given, ids);
    throw new UsageError(`Unknown tool "${given}".${didYouMean(guess)}\nKnown tools: ${ids.join(', ')}`);
  });
  return tools && [...new Set(tools)];
}

function parseDate(value, name) {
  let real = false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    try { real = addDays(value, 0) === value; } catch { /* not a calendar date */ }
  }
  if (!real) throw new UsageError(`--${name} must be a real date written as YYYY-MM-DD, not "${value}".`);
  return value;
}

function choice(value, name, allowed) {
  if (value === undefined || allowed.includes(value)) return value;
  throw new UsageError(`Unknown ${name} "${value}".${didYouMean(closest(value, allowed))} Choose ${allowed.join(', ')}.`);
}

function parseColors(values) {
  if (!values) return undefined;
  return Object.fromEntries(parseList(values, 'color').map((pair) => {
    const at = pair.indexOf('=');
    if (at < 1 || at === pair.length - 1) throw new UsageError(`--color must look like accent=#2f81f7, not "${pair}".`);
    return [pair.slice(0, at).trim(), pair.slice(at + 1).trim()];
  }));
}

function parseCommand(name) {
  if (Object.hasOwn(COMMANDS, name)) return name;
  throw new UsageError(`Unknown command "${name}".${didYouMean(closest(name, Object.keys(COMMANDS)))}`);
}

export function parse(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, strict: true, allowPositionals: true });
  } catch (error) {
    if (!String(error.code).startsWith('ERR_PARSE_ARGS')) throw error;
    const unknown = error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && /'(-[^']*)'/.exec(error.message)?.[1];
    if (!unknown) throw new UsageError(error.message.split(/\.\s|\n/)[0].replace(/\.?$/, '.'));
    const guess = closest(unknown.replace(/^-+/, ''), Object.keys(OPTIONS));
    throw new UsageError(`Unknown option "${unknown}".${didYouMean(guess && `--${guess}`)}`);
  }
  const { values, positionals } = parsed;
  const color = !values['no-color'];
  if (values.version) return { command: 'version', color };
  const command = parseCommand(positionals[0] ?? 'summary');
  const extra = positionals.slice(1);
  if (command === 'help' && extra.length === 1) return { command, topic: parseCommand(extra[0]), color };
  if (extra.length) throw new UsageError(`Unexpected argument "${extra[0]}".`);
  if (values.help || command === 'help') return { command: 'help', topic: command, color };

  const spec = COMMANDS[command];
  for (const name of Object.keys(values)) {
    if (GLOBAL.includes(name) || spec.options.includes(name)) continue;
    if (command === 'all' && FILTERS.includes(name)) throw new UsageError(`"all" always covers all time. For chosen dates, use "${BRAND.cli} summary --${name} ...".`);
    throw new UsageError(`--${name} does not apply to "${command}".`);
  }
  if (values.output === '') throw new UsageError('--output needs a file name.');
  if (values.force && !values.output) throw new UsageError('--force only applies together with --output.');

  const range = choice(values.range, 'range', Object.keys(RANGES));
  if (range && (values.since !== undefined || values.until !== undefined)) throw new UsageError('Use either --range or --since/--until, not both.');
  const since = values.since === undefined ? undefined : parseDate(values.since, 'since');
  const until = values.until === undefined ? undefined : parseDate(values.until, 'until');
  if (since && until && since > until) throw new UsageError(`--since (${since}) is after --until (${until}).`);

  const request = {
    command, color, json: Boolean(values.json), output: values.output, force: Boolean(values.force),
    range: since || until ? 'custom' : range ?? spec.range, since, until,
    tools: parseTools(values.tool), models: parseList(values.model, 'model'),
  };
  if (command === 'export') {
    const byName = /\.(json|csv)$/i.exec(values.output ?? '')?.[1].toLowerCase();
    request.format = choice(values.format, 'format', ['json', 'csv']) ?? byName ?? 'json';
    request.period = choice(values.period, 'period', PERIODS) ?? 'daily';
    request.includeProjects = Boolean(values['include-projects']);
    if (request.format === 'csv' && request.period !== 'daily') throw new UsageError('CSV exports always have one line per day. Use --format json with --period.');
  }
  if (command === 'card') {
    request.list = Boolean(values.list);
    if (request.json && !request.list) throw new UsageError('--json only applies to "card --list". A card is an SVG file.');
    const extra = Object.keys(values).find((k) => !['list', 'json', 'no-color'].includes(k));
    if (request.list && extra) throw new UsageError(`--list shows the available choices and cannot be combined with --${extra}.`);
    // Only options the user set are passed on, so card defaults stay in one place.
    request.card = Object.fromEntries(Object.entries({
      theme: values.theme, layout: values.layout, stats: parseList(values.stats, 'stats'), range, title: values.title,
      sources: request.tools, colors: parseColors(values.color), hideBorder: values['hide-border'],
      showBranding: values['hide-branding'] && false, showDate: values['hide-date'] && false,
    }).filter(([, v]) => v !== undefined));
  }
  return request;
}
