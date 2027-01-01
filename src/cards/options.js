// Card options: what can be chosen, defaults, and validation. Pure.
import { RANGES } from '../core/aggregate.js';
import { COLOR_KEYS, HEX, toHex6 } from './color.js';
import { clean } from './text.js';
import { THEMES } from './themes.js';

const named = (entries) => Object.freeze(Object.fromEntries(Object.entries(entries).map(([id, name]) => [id, Object.freeze({ name })])));

export const LAYOUTS = named({ standard: 'Standard', compact: 'Compact', wide: 'Wide', breakdown: 'Breakdown' });

export const STATS = named({
  totalTokens: 'Total tokens',
  input: 'Input tokens',
  output: 'Output tokens',
  cacheRead: 'Cache read tokens',
  cacheWrite: 'Cache write tokens',
  cost: 'API-equivalent cost (estimate)',
  activeDays: 'Active days',
  currentStreak: 'Current streak',
  longestStreak: 'Longest streak',
  topModel: 'Top model',
  topTool: 'Top tool',
  models: 'Model breakdown',
  tools: 'Tool breakdown',
  activity: 'Activity chart',
});

export const RANGE_NAMES = Object.freeze({ today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', '365d': 'Last 365 days', all: 'All time' });
export const TITLE_MAX = 60;

export const DEFAULT_OPTIONS = Object.freeze({
  theme: 'auto',
  layout: 'standard',
  stats: Object.freeze(['totalTokens', 'output', 'activeDays', 'longestStreak', 'models', 'activity']),
  range: '90d',
  title: 'AI coding usage',
  sources: Object.freeze([]), // empty means every tool
  colors: Object.freeze({}), // overrides for the theme's colors
  hideBorder: false,
  showBranding: true,
  showDate: true,
});

const show = (v) => { try { return clean(JSON.stringify(v) ?? String(v)).slice(0, 60); } catch { return typeof v; } };
const fail = (message) => { throw new RangeError(message); };
const oneOf = (label, value, choices) => (typeof value === 'string' && Object.hasOwn(choices, value) ? value
  : fail(`Unknown card ${label} ${show(value)}. Choose one of: ${Object.keys(choices).join(', ')}`));
const list = (label, value) => (Array.isArray(value) ? value : fail(`Card ${label} must be a list, not ${show(value)}`));

/** Fills in defaults and validates. Throws RangeError for anything invalid. */
export function normalizeOptions(partial = {}) {
  if (partial === null || typeof partial !== 'object' || Array.isArray(partial)) fail(`Card options must be an object, not ${show(partial)}`);
  const given = Object.fromEntries(Object.entries(partial).filter(([, v]) => v !== undefined));
  for (const key of Object.keys(given)) if (!Object.hasOwn(DEFAULT_OPTIONS, key)) fail(`Unknown card option ${show(key)}. Options are: ${Object.keys(DEFAULT_OPTIONS).join(', ')}`);
  const o = { ...DEFAULT_OPTIONS, ...given };

  const stats = [...new Set(list('stats', o.stats).map((id) => oneOf('statistic', id, STATS)))];
  if (!stats.length) fail(`Select at least one card statistic: ${Object.keys(STATS).join(', ')}`);
  const sources = [...new Set(list('sources', o.sources).map((id) =>
    (typeof id === 'string' && /^[\w.-]{1,64}$/.test(id) ? id : fail(`Invalid tool id ${show(id)} in card sources`))))];
  if (typeof o.title !== 'string') fail(`Card title must be text, not ${show(o.title)}`);
  if (o.colors === null || typeof o.colors !== 'object' || Array.isArray(o.colors)) fail(`Card colors must be an object, not ${show(o.colors)}`);
  const colors = {};
  for (const [key, value] of Object.entries(o.colors)) {
    if (value === undefined || value === null) continue;
    if (!COLOR_KEYS.includes(key)) fail(`Unknown card color ${show(key)}. Choose from: ${COLOR_KEYS.join(', ')}`);
    if (typeof value !== 'string' || !HEX.test(value)) fail(`Card color "${key}" must be a hex color such as #1f6feb, not ${show(value)}`);
    colors[key] = toHex6(value);
  }
  for (const key of ['hideBorder', 'showBranding', 'showDate']) if (typeof o[key] !== 'boolean') fail(`Card option "${key}" must be true or false, not ${show(o[key])}`);

  return {
    theme: oneOf('theme', o.theme, THEMES),
    layout: oneOf('layout', o.layout, LAYOUTS),
    stats,
    range: oneOf('range', o.range, RANGES),
    title: [...clean(o.title)].slice(0, TITLE_MAX).join('').trim(),
    sources, colors,
    hideBorder: o.hideBorder, showBranding: o.showBranding, showDate: o.showDate,
  };
}
