// Plain-text rendering: safe text, color, wrapping, and tables that fit the terminal.
import { stripVTControlCharacters } from 'node:util';
import { formatField, formatTokens, formatTotalCost } from '../core/format.js';

/** Remove terminal control sequences and invisible or direction-changing characters from untrusted text. */
export const clean = (value) => stripVTControlCharacters(String(value)).replace(/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/gu, '');
/** Same, but keeps line breaks. */
export const cleanLines = (value) => String(value).split(/\r?\n/).map(clean).join('\n');

/** Indented JSON. C1 controls and direction marks are legal in JSON but unsafe on a terminal, so escape them too. */
export const toJson = (value) => `${JSON.stringify(value, null, 2)
  .replace(/[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const charWidth = (c) => (/\p{M}/u.test(c) ? 0 : WIDE.test(c) ? 2 : 1);
export const textWidth = (s) => [...s].reduce((n, c) => n + charWidth(c), 0);

function fit(s, width) {
  if (textWidth(s) <= width) return s;
  let out = '', used = 0;
  for (const c of s) {
    if (used + charWidth(c) > width - 1) break;
    out += c; used += charWidth(c);
  }
  return `${out}…`;
}

export function useColor(allowed, env, stream) {
  if (!allowed || env.NO_COLOR) return false;
  if (env.FORCE_COLOR !== undefined) return !['0', 'false'].includes(env.FORCE_COLOR);
  return Boolean(stream.isTTY) && env.TERM !== 'dumb';
}

export function terminalWidth(env, stream) {
  // Some Windows consoles add a blank line when the last column is filled, so leave it free.
  const n = stream.columns ? stream.columns - 1 : Number.parseInt(env.COLUMNS, 10) || 80;
  return Math.min(Math.max(n, 40), 160);
}

export const palette = (on) => {
  const wrap = (open, close) => (s) => (on ? `\x1b[${open}m${s}\x1b[${close}m` : s);
  return { bold: wrap(1, 22), dim: wrap(2, 22), accent: wrap(36, 39) };
};

export function wrapText(s, width) {
  const lines = [''];
  for (const word of s.split(' ')) {
    const last = lines.at(-1);
    if (last && textWidth(last) + 1 + textWidth(word) > width) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines.join('\n');
}

/**
 * columns: [{ name, short, left, drop, full, compact }]. The first column is the label.
 * full(row) and compact(row) return text. Columns with a drop number are removed in that
 * order when the table is too wide; the label is shortened last.
 */
export function table(columns, rows, { width, style, footer }) {
  const all = footer ? [...rows, footer] : rows;
  const hidden = [];
  let shown = columns, compact = false, cells, widths;
  const measure = () => {
    cells = [shown.map((c) => (compact && c.short) || c.name), ...all.map((r) => shown.map((c) => (compact && c.compact ? c.compact : c.full)(r)))];
    widths = shown.map((_, i) => Math.max(...cells.map((line) => textWidth(line[i]))));
    return widths.reduce((a, b) => a + b, 0) + 2 * (shown.length - 1);
  };
  let size = measure();
  if (size > width) { compact = true; size = measure(); }
  while (size > width) {
    const next = shown.filter((c) => c.drop).sort((a, b) => a.drop - b.drop)[0];
    if (!next) break;
    shown = shown.filter((c) => c !== next);
    hidden.push(next.name);
    size = measure();
  }
  if (size > width) widths[0] = Math.max(8, widths[0] - (size - width));

  const line = (row) => row.map((cell, i) => {
    const s = fit(cell, widths[i]), pad = ' '.repeat(widths[i] - textWidth(s));
    return shown[i].left ? s + pad : pad + s;
  }).join('  ').trimEnd();
  const rule = style.dim('-'.repeat(widths.reduce((a, b) => a + b, 0) + 2 * (shown.length - 1)));
  const [head, ...body] = cells;
  const foot = footer ? body.pop() : null;
  return { text: [style.bold(line(head)), rule, ...body.map(line), ...(foot ? [rule, style.bold(line(foot))] : [])].join('\n'), hidden };
}

const tokenColumn = (name, key, extra) => ({ name, full: (r) => formatField(r, key), compact: (r) => formatField(r, key, formatTokens), ...extra });

/** Tokens whose cost is already counted in model rows. */
export const isIncluded = (t) => t.cost === null && t.total > 0 && t.unpricedTokens === 0;

export const costText = (t) => (isIncluded(t) ? '-' : formatTotalCost(t));

/** Token columns shared by every usage table. "Other" is left out when it is zero throughout. */
export function usageColumns(label, rows, { share } = {}) {
  const sum = rows.reduce((n, r) => n + r.total, 0);
  const percent = (r) => (sum ? `${((r.total / sum) * 100).toFixed(1)}%` : '-');
  return [
    { name: label, left: true, full: (r) => r.label },
    tokenColumn('Input', 'input', { drop: 5 }), tokenColumn('Output', 'output', { drop: 6 }),
    tokenColumn('Cache read', 'cacheRead', { short: 'Cache rd', drop: 4 }), tokenColumn('Cache write', 'cacheWrite', { short: 'Cache wr', drop: 3 }),
    ...(rows.some((r) => r.other > 0) ? [tokenColumn('Other', 'other', { drop: 2 })] : []),
    tokenColumn('Total', 'total'),
    ...(share ? [{ name: 'Share', full: (r) => (r.isTotal ? '' : percent(r)), drop: 1 }] : []),
    { name: 'Est. cost', full: costText },
  ];
}
