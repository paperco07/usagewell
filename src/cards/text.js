// Text safety and width estimates for SVG, where nothing can be measured at generation time. Pure.

/** Removes characters XML forbids, lone surrogates, and invisible or direction-changing characters. */
export const clean = (value) => String(value)
  .replace(/[\t\n\r\u2028\u2029]+/g, ' ')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
  .replace(/ {2,}/g, ' ').trim();

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeXml = (value) => clean(value).replace(/[&<>"']/g, (ch) => ENTITIES[ch]);

const charWidth = (ch) => {
  const code = ch.codePointAt(0);
  if (code >= 0x1f000) return 1.4; // emoji
  if (code >= 0x1100) return code >= 0x2000 && code < 0x2e80 ? 0.9 : 1.05;
  if (code >= 0x0300) return 0.75;
  if (code > 0x7e) return 0.66;
  if (/[ijl.,:;'|!]/.test(ch)) return 0.28;
  if (/[ftrI()[\]/\\ -]/.test(ch)) return 0.38;
  if (/[mwMW%@]/.test(ch)) return 0.92;
  if (/[A-Z&]/.test(ch)) return 0.7;
  return 0.58;
};
/** Deliberately slightly wide, because each viewer's system font differs. */
export const textWidth = (text, size, weight = 400) =>
  [...text].reduce((w, ch) => w + charWidth(ch), 0) * size * (weight >= 600 ? 1.06 : 1);

/** Shortens text with an ellipsis so it fits. */
export function fit(text, max, size, weight) {
  if (textWidth(text, size, weight) <= max) return text;
  const chars = [...text];
  while (chars.length && textWidth(`${chars.join('')}…`, size, weight) > max) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}
