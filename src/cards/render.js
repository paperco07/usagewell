// Draws a card as one self-contained SVG string. Pure and deterministic.
import { BRAND } from '../core/brand.js';
import { contrast, mix } from './color.js';
import { activityCaption, describeCard, formatDate, formatShare, rangeText } from './describe.js';
import { normalizeOptions } from './options.js';
import { clean, escapeXml, fit, textWidth } from './text.js';
import { THEMES } from './themes.js';

const FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif';
const PAD = 24;
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/; // keeps right-to-left names from reordering their neighbors
const n = (v) => String(Math.round(v * 100) / 100);
const attrs = (a) => Object.entries(a).map(([k, v]) => ` ${k}="${typeof v === 'number' ? n(v) : escapeXml(v)}"`).join('');

/** Collects shapes. Every string passes through escapeXml. */
class Canvas {
  body = [];
  /** Differently styled words in one run, so the viewer's own font decides the spacing. Returns the estimated width. */
  phrase(x, y, words) {
    this.body.push(`<text${attrs({ x, y })}>${words.map(({ value, size, weight = 400, cls }, i) =>
      `<tspan${attrs({ class: cls, 'font-size': size, ...(weight !== 400 ? { 'font-weight': weight } : {}), ...(i ? { dx: size * 0.5 } : {}), ...(RTL.test(value) ? { 'unicode-bidi': 'isolate' } : {}) })}>${escapeXml(value)}</tspan>`).join('')}</text>`);
    return words.reduce((sum, { value, size, weight }, i) => sum + textWidth(clean(value), size, weight) + (i ? size * 0.5 : 0), 0);
  }
  shape(tag, a) { this.body.push(`<${tag}${attrs(a)}/>`); }
  rect(x, y, width, height, cls, rx = 0) { this.shape('rect', { x, y, width, height, class: cls, ...(rx ? { rx } : {}) }); }
  rule(x1, y, x2) { this.shape('path', { d: `M${n(x1)} ${n(y)}H${n(x2)}`, class: 'bd' }); }
  /** Returns the estimated width of what was drawn. */
  text(x, y, value, { size = 13, weight = 400, cls = 'fg', max = Infinity, end = false } = {}) {
    const shown = fit(clean(value), max, size, weight);
    this.body.push(`<text${attrs({ x, y, class: cls, 'font-size': size, ...(weight !== 400 ? { 'font-weight': weight } : {}), ...(end ? { 'text-anchor': 'end' } : {}) })}>${escapeXml(shown)}</text>`);
    return textWidth(shown, size, weight);
  }
}

// ---- Colors ----

const SHADES = [0, 0.22, 0.4, 0.55, 0.68, 0.78];
function palette(c) {
  const rules = {
    '.bg': `fill:${c.background}`, '.fg': `fill:${c.text}`, '.mu': `fill:${c.muted}`, '.ac': `fill:${c.accent}`,
    '.tr': `fill:${mix(c.background, c.text, 0.13)}`, '.bd': `fill:none;stroke:${c.border}`,
  };
  SHADES.forEach((t, i) => {
    const fill = mix(c.accent, c.background, t);
    rules[`.s${i}`] = `fill:${fill}`;
    rules[`.l${i}`] = `fill:${contrast(fill, '#ffffff') >= contrast(fill, '#000000') ? '#ffffff' : '#000000'}`;
  });
  rules['.s6'] = `fill:${mix(c.background, c.text, 0.3)}`;
  rules['.l6'] = `fill:${contrast(mix(c.background, c.text, 0.3), '#ffffff') >= contrast(mix(c.background, c.text, 0.3), '#000000') ? '#ffffff' : '#000000'}`;
  return Object.entries(rules).map(([k, v]) => `${k}{${v}}`).join('');
}
const shade = (part, i) => (part.other ? 6 : Math.min(i, SHADES.length - 1));

// ---- Shared pieces. Each takes the y it starts at and returns the y it ends at. ----

function header(cv, w, data, o) {
  const range = rangeText(data);
  if (!o.title) { cv.text(PAD, PAD + 12, range, { size: 14, weight: 600, max: w - 2 * PAD }); return PAD + 18; }
  const used = cv.text(w - PAD, PAD + 12, range, { size: 12, cls: 'mu', end: true });
  cv.text(PAD, PAD + 12, o.title, { size: 14, weight: 600, max: w - 2 * PAD - used - 16 });
  return PAD + 18;
}

function mark(cv, x, y) {
  [5, 10, 7].forEach((h, i) => cv.rect(x + i * 4, y + 11 - h, 3, h, 'ac', 1));
  cv.text(x + 17, y + 11, BRAND.name, { size: 11, weight: 600, cls: 'mu' });
}

/** Made-with mark on the left, date on the right. */
function footer(cv, x, w, y, data, o) {
  if (!o.showBranding && !data.updated) return y;
  if (o.showBranding) {
    mark(cv, x, y);
  }
  if (data.updated) {
    const text = `Updated ${formatDate(data.updated)}`;
    if (o.showBranding) cv.text(x + w, y + 11, text, { size: 11, cls: 'mu', end: true });
    else cv.text(x, y + 11, text, { size: 11, cls: 'mu' });
  }
  return y + 14;
}

/** The first statistic: number and name read as one phrase, wrapping the name only when it must. */
function lead(cv, x, y, w, s, size) {
  let shown = size;
  while (shown > size * 0.55 && textWidth(s.value, shown, 600) > w) shown -= 1;
  const base = y + shown * 0.76;
  if (textWidth(s.value, shown, 600) + 10 + textWidth(s.label, 14) <= w) {
    cv.phrase(x, base, [{ value: s.value, size: shown, weight: 600, cls: 'fg' }, { value: s.label, size: 14, cls: 'mu' }]);
    return base + 4;
  }
  cv.text(x, base, s.value, { size: shown, weight: 600, max: w });
  cv.text(x, base + 27, s.label, { size: 14, cls: 'mu', max: w });
  return base + 31;
}

/** Name left, value right, hairline between. Long values, and a last odd row, take the full width. */
function ledger(cv, x, y, w, items, columns) {
  const gap = 28, row = 29;
  const colW = (w - gap * (columns - 1)) / columns;
  const lines = [];
  for (const s of items) {
    const wide = textWidth(s.label, 13) + textWidth(s.value, 13, 600) + 12 > colW;
    const line = lines.at(-1);
    if (!wide && line && !line.wide && line.items.length < columns) line.items.push(s);
    else lines.push({ wide, items: [s] });
  }
  lines.forEach((line, i) => {
    const each = line.wide || (columns === 2 && line.items.length === 1) ? w : colW;
    line.items.forEach((s, j) => {
      const left = x + j * (each + gap), base = y + i * row + 19;
      if (i) cv.rule(left, y + i * row + 0.5, left + each);
      const label = cv.text(left, base, s.label, { size: 13, cls: 'mu' });
      cv.text(left + each, base, s.value, { size: 13, weight: 600, end: true, max: each - label - 10 });
    });
  });
  return y + lines.length * row;
}

/** Heading plus one bar per name. */
function bars(cv, x, y, w, s) {
  cv.text(x, y + 11, s.label, { size: 13, weight: 600 });
  if (!s.parts.length) { cv.text(x, y + 34, 'No usage in this period', { size: 13, cls: 'mu' }); return y + 40; }
  const nameW = Math.min(w * 0.5, Math.max(...s.parts.map((p) => textWidth(p.name, 13)))), pctW = 40, left = x + nameW + 12, barW = w - nameW - 12 - pctW;
  s.parts.forEach((p, i) => {
    const base = y + 35 + i * 22;
    cv.text(x, base, p.name, { size: 13, cls: 'mu', max: nameW });
    cv.rect(left, base - 8, barW, 7, 'tr', 3.5);
    cv.rect(left, base - 8, Math.max(7, barW * p.share), 7, p.other ? 's6' : 'ac', 3.5);
    cv.text(x + w, base, formatShare(p.share), { size: 13, weight: 600, end: true });
  });
  return y + 40 + (s.parts.length - 1) * 22;
}

/** One whole split into parts. Tall bars print shares inside when they fit. */
function split(cv, x, y, w, parts, h) {
  const gap = 2, min = h > 10 ? 4 : 3;
  const room = w - gap * (parts.length - 1);
  const small = parts.filter((p) => p.share * room < min);
  const scale = (room - small.length * min) / parts.reduce((sum, p) => sum + (small.includes(p) ? 0 : p.share), 0);
  let left = x;
  parts.forEach((p, i) => {
    const width = small.includes(p) ? min : p.share * scale;
    cv.rect(left, y, width, h, `s${shade(p, i)}`, h > 10 ? 4 : h / 2);
    const text = formatShare(p.share);
    if (h > 10 && textWidth(text, 13, 600) + 16 <= width) cv.text(left + 9, y + h / 2 + 4.5, text, { size: 13, weight: 600, cls: `l${shade(p, i)}` });
    left += width + gap;
  });
  return y + h;
}

/** Columns standing on a baseline. */
function columns(cv, x, bottom, w, h, levels, widest = 28) {
  const slot = w / levels.length, width = Math.min(widest, Math.max(1, slot - Math.min(3, slot * 0.3)));
  levels.forEach((level, i) => {
    const left = x + i * slot + (slot - width) / 2, tall = level ? Math.max(3, h * level / 100) : 2;
    const r = Math.min(3, width / 2, tall / 2), top = bottom - tall;
    cv.shape('path', { class: level ? 'ac' : 'tr', d: `M${n(left)} ${n(bottom)}V${n(top + r)}q0 ${n(-r)} ${n(r)} ${n(-r)}h${n(width - 2 * r)}q${n(r)} 0 ${n(r)} ${n(r)}V${n(bottom)}z` });
  });
}

/** A year at a glance: one dot per day, area proportional to tokens, weeks across and Monday first. */
function dots(cv, x, y, w, bins) {
  const { offset } = bins;
  const weeks = Math.ceil((bins.levels.length + offset) / 7);
  const pitch = w / weeks, r = pitch * 0.46, top = y + 18;
  let labelEnd = -Infinity, month = null;
  bins.levels.forEach((level, i) => {
    const cx = x + Math.floor((i + offset) / 7) * pitch + pitch / 2, cy = top + ((i + offset) % 7) * pitch + pitch / 2;
    const date = bins.start && new Date(Date.parse(bins.start) + i * 86_400_000).toISOString().slice(0, 10);
    if (date && date.slice(5, 7) !== month) {
      month = date.slice(5, 7);
      const name = formatDate(date).slice(0, 3), left = cx - pitch / 2;
      if (left > labelEnd && left + textWidth(name, 11) <= x + w) labelEnd = left + 8 + cv.text(left, y + 9, name, { size: 11, cls: 'mu' });
    }
    cv.shape('circle', { cx, cy, r: level ? Math.max(1.3, r * Math.sqrt(level / 100)) : Math.min(1, pitch * 0.1), class: level ? 'ac' : 'mu' });
  });
  return top + 7 * pitch;
}

const numbersOf = (data) => data.stats.filter((s) => 'value' in s);
const splitsOf = (data) => data.stats.filter((s) => s.parts);
const binsOf = (data) => data.stats.find((s) => s.bins)?.bins;
const nothing = (cv, y) => { cv.text(PAD, y + 14, 'Nothing to show for this period', { cls: 'mu' }); return y + 20; };

/** Activity columns that the card stands on, running edge to edge. With dates on, a second line says when the card was updated. Returns the card height. */
function skyline(cv, w, y, h, bins, data, o) {
  cv.text(PAD, y + 11, activityCaption(bins), { size: 11, cls: 'mu', max: w - 2 * PAD - 90 });
  if (o.showBranding) mark(cv, w - PAD - 17 - textWidth(BRAND.name, 11, 600), y);
  if (data.updated) {
    y += 16;
    cv.text(PAD, y + 11, `Updated ${formatDate(data.updated)}`, { size: 11, cls: 'mu' });
  }
  const bottom = y + 22 + h;
  columns(cv, 5, bottom, w - 10, h, bins.levels, 40);
  return bottom;
}

// ---- Layouts. Each draws and returns its height. ----

const DRAW = {
  standard: { width: 480, draw(cv, w, data, o) {
    const inner = w - 2 * PAD, [first, ...rest] = numbersOf(data), bins = binsOf(data);
    let y = header(cv, w, data, o) + 20;
    if (first) y = lead(cv, PAD, y, inner, first, 50) + 12;
    if (rest.length) y = ledger(cv, PAD, y, inner, rest, 2) + 6;
    for (const s of splitsOf(data)) y = bars(cv, PAD, y + 12, inner, s) + 8;
    if (!data.stats.length) y = nothing(cv, y);
    if (bins) return skyline(cv, w, y + 16, 66, bins, data, o);
    return footer(cv, PAD, inner, y + 14, data, o) + PAD - 4;
  } },

  // A few lines of running text with small figures: made to sit in the flow of a README.
  compact: { width: 440, draw(cv, w, data, o) {
    const pad = 18, inner = w - 2 * pad, [first, ...rest] = numbersOf(data), bins = binsOf(data);
    let y = pad;
    if (o.title) { cv.text(pad, y + 10, o.title, { size: 12, weight: 600, max: inner - 176 }); }
    if (o.title) cv.text(w - pad, y + 10, rangeText(data), { size: 12, cls: 'mu', end: true, max: 170 });
    else cv.text(pad, y + 10, rangeText(data), { size: 12, weight: 600, max: inner });
    y += 24;
    const chartW = bins ? (first ? 132 : inner) : 0;
    if (bins) columns(cv, w - pad - chartW, y + 28, chartW, 28, bins.levels, first ? 10 : 40);
    if (first) y = Math.max(lead(cv, pad, y, inner - (chartW ? chartW + 16 : 0), first, 32), bins ? y + 28 : 0) + 8;
    else if (bins) { cv.text(pad, y + 44, activityCaption(bins), { size: 12, cls: 'mu', max: inner }); y += 50; }
    // Greedy wrap of "name value" pairs.
    let x = pad;
    if (rest.length) y += 14;
    for (const s of rest) {
      const max = inner - textWidth(s.label, 12.5) - 6, value = fit(clean(s.value), max, 12.5, 600);
      const width = textWidth(s.label, 12.5) + 5 + textWidth(value, 12.5, 600);
      if (x > pad && x + width > w - pad) { x = pad; y += 20; }
      x += cv.phrase(x, y, [{ value: s.label, size: 12.5, cls: 'mu' }, { value, size: 12.5, weight: 600, cls: 'fg' }]) + 14;
    }
    if (rest.length) y += 6;
    for (const s of splitsOf(data)) {
      y += 10;
      if (!s.parts.length) { cv.text(pad, y + 10, `${s.label}: no usage in this period`, { size: 12, cls: 'mu', max: inner }); y += 14; continue; }
      y = split(cv, pad, y, inner, s.parts, 6) + 15;
      x = pad;
      s.parts.forEach((p, i) => {
        const share = formatShare(p.share), name = fit(clean(p.name), 190, 12), width = 13 + textWidth(name, 12) + 5 + textWidth(share, 12, 600);
        if (x > pad && x + width > w - pad) { x = pad; y += 18; }
        cv.rect(x, y - 8, 8, 8, `s${shade(p, i)}`, 2);
        cv.phrase(x + 13, y, [{ value: name, size: 12, cls: 'mu' }, { value: share, size: 12, weight: 600, cls: 'fg' }]);
        x += width + 14;
      });
      y += 4;
    }
    if (!data.stats.length) y = nothing(cv, y);
    const end = footer(cv, pad, inner, y + 10, data, o);
    return end + pad - 4;
  } },

  // Numbers beside breakdowns, with activity across the full width below.
  wide: { width: 840, draw(cv, w, data, o) {
    const inner = w - 2 * PAD, [first, ...rest] = numbersOf(data), parts = splitsOf(data), bins = binsOf(data);
    let y = header(cv, w, data, o) + 22;
    if (!data.stats.length) y = nothing(cv, y);
    const many = rest.length > 5;
    const leftW = !parts.length ? inner : first ? (many ? 420 : 272) : 0;
    let left = y, right = y;
    if (first) {
      left = lead(cv, PAD, y, leftW, first, parts.length ? 46 : 54) + 14;
      if (rest.length) left = ledger(cv, PAD, left, leftW, rest, !parts.length ? 3 : many ? 2 : 1);
    }
    if (parts.length) {
      const x = PAD + (leftW ? leftW + 48 : 0), rw = w - PAD - x;
      if (many) for (const s of parts) right = bars(cv, x, right, rw, s) + 20;
      else {
        const each = (rw - 36 * (parts.length - 1)) / parts.length;
        right = Math.max(...parts.map((s, i) => bars(cv, x + i * (each + 36), y, each, s)));
      }
    }
    y = Math.max(left, right);
    if (bins) {
      if (first || parts.length) y += 26;
      cv.text(PAD, y + 11, activityCaption(bins), { size: 12, cls: 'mu', max: inner });
      if (bins.calendar) y = dots(cv, PAD, y + 24, inner, bins);
      else { y += 24 + 96; columns(cv, PAD, y, inner, 96, bins.levels, 40); }
    }
    return footer(cv, PAD, inner, y + 20, data, o) + PAD - 4;
  } },

  // Shares first, as large split bars with a table under each.
  breakdown: { width: 480, draw(cv, w, data, o) {
    const inner = w - 2 * PAD, numbers = numbersOf(data), bins = binsOf(data);
    let y = header(cv, w, data, o) + 16;
    for (const s of splitsOf(data)) {
      cv.text(PAD, y + 11, s.label, { size: 13, cls: 'mu' });
      y += 22;
      if (!s.parts.length) { cv.text(PAD, y + 12, 'No usage in this period', { size: 13 }); y += 30; continue; }
      y = split(cv, PAD, y, inner, s.parts, 28) + 8;
      const half = (inner - 28) / 2, rows = Math.ceil(s.parts.length / 2);
      s.parts.forEach((p, i) => {
        const x = PAD + (i >= rows ? half + 28 : 0), base = y + 16 + (i % rows) * 22;
        cv.rect(x, base - 9, 10, 10, `s${shade(p, i)}`, 2.5);
        const share = textWidth(formatShare(p.share), 13, 600);
        cv.text(x + 17, base, p.name, { size: 13, max: half - 17 - share - 8 });
        cv.text(x + half, base, formatShare(p.share), { size: 13, weight: 600, end: true });
      });
      y += rows * 22 + 20;
    }
    if (numbers.length) {
      if (splitsOf(data).length) { cv.rule(PAD, y - 3.5, w - PAD); y += 6; }
      y = ledger(cv, PAD, y, inner, numbers, 2) + 8;
    }
    if (bins) {
      cv.text(PAD, y + 13, activityCaption(bins), { size: 11, cls: 'mu', max: inner });
      columns(cv, PAD, y + 58, inner, 34, bins.levels, 16);
      y += 66;
    }
    if (!data.stats.length) y = nothing(cv, y);
    return footer(cv, PAD, inner, y + 10, data, o) + PAD - 4;
  } },
};

/** Returns a complete SVG document. The same input always gives the same output. */
export function renderCard(cardData, options) {
  const o = normalizeOptions(options);
  const { width, draw } = DRAW[o.layout];
  const cv = new Canvas();
  const height = Math.ceil(draw(cv, width, cardData, o));
  const theme = THEMES[o.theme];
  const css = `text{font-family:${FONT}}${palette({ ...theme.colors, ...o.colors })}`
    + (theme.darkColors ? `@media (prefers-color-scheme:dark){${palette({ ...theme.darkColors, ...o.colors })}}` : '');
  const frame = { x: 0.5, y: 0.5, width: width - 1, height: height - 1, rx: 8 };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="card-title card-desc">`
    + `<title id="card-title">${escapeXml(o.title || 'AI coding usage')}</title>`
    + `<desc id="card-desc">${escapeXml(describeCard(cardData, o).join('. '))}</desc>`
    + `<style>${css}</style><defs><clipPath id="card-edge"><rect${attrs(frame)}/></clipPath></defs>`
    + `<rect${attrs({ ...frame, class: 'bg' })}/><g clip-path="url(#card-edge)">${cv.body.join('')}</g>`
    + `${o.hideBorder ? '' : `<rect${attrs({ ...frame, class: 'bd' })}/>`}</svg>\n`;
}
