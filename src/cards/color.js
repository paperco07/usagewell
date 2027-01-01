// Small color helpers for cards. Pure.
export const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export const COLOR_KEYS = Object.freeze(['background', 'text', 'muted', 'accent', 'border']);

export const toHex6 = (hex) => (hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex).toLowerCase();
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(toHex6(hex).slice(i, i + 2), 16));

/** Blend: 0 is all a, 1 is all b. */
export const mix = (a, b, t) => {
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
};

const luminance = (hex) => {
  const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio, 1 to 21. */
export const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
