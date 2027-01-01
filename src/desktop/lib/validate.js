// Checks on everything the renderer sends to the main process.
import { isPlainObject } from './settings.js';

export const MAX_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_CLIPBOARD_BYTES = 1024 * 1024;
const KINDS = { json: 'JSON', csv: 'CSV', svg: 'SVG image' };
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

export function parseSnapshotRequest(arg) {
  if (arg === undefined || arg === null) return { refresh: false };
  if (!isPlainObject(arg) || (arg.refresh !== undefined && typeof arg.refresh !== 'boolean')) throw new TypeError('Invalid snapshot request');
  return { refresh: arg.refresh === true };
}

/** Keep only a plain base name and force the extension that matches the kind. */
export function safeFileName(name, kind) {
  const base = name.split(/[\\/]/).at(-1).replace(new RegExp(`\\.${kind}$`, 'i'), '')
    .replace(/[^\p{L}\p{N} ._()-]/gu, '-').replace(/^[ .]+|[ .]+$/g, '').slice(0, 100);
  return `${!base || RESERVED.test(base.split('.')[0]) ? 'usagewell' : base}.${kind}`;
}

export function parseSaveRequest(arg) {
  if (!isPlainObject(arg)) throw new TypeError('Invalid save request');
  const { kind, suggestedName, content } = arg;
  if (typeof kind !== 'string' || !Object.hasOwn(KINDS, kind)) throw new TypeError('This file type cannot be saved');
  if (typeof suggestedName !== 'string' || suggestedName.length > 255) throw new TypeError('Invalid file name');
  if (typeof content !== 'string' || content.length === 0) throw new TypeError('There is nothing to save');
  if (content.length > MAX_FILE_BYTES || Buffer.byteLength(content) > MAX_FILE_BYTES) throw new RangeError('The file is too large to save. Choose a shorter range.');
  return { kind, name: safeFileName(suggestedName, kind), content, filter: { name: KINDS[kind], extensions: [kind] } };
}

/** Electron's clipboard write can fail after it was called, so its result has to be awaited. */
export async function copyText(clipboard, arg) {
  try { await clipboard.writeText(parseClipboardText(arg)); return { ok: true }; } catch { return { ok: false }; }
}

export function parseClipboardText(arg) {
  if (typeof arg !== 'string' || Buffer.byteLength(arg) > MAX_CLIPBOARD_BYTES) throw new TypeError('Invalid clipboard text');
  return arg;
}
