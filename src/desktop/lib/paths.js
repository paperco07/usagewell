// Maps app:// URLs to files. Only the renderer, the card code, and a few pure core modules are reachable.
import { join, extname } from 'node:path';

export const APP_SCHEME = 'app';
export const APP_HOST = 'usagewell';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_URL = `${APP_ORIGIN}/desktop/renderer/index.html`;

const FOLDERS = ['desktop/renderer/', 'cards/'];
const CORE = new Set(['aggregate', 'format', 'catalog', 'export', 'brand'].map((n) => `core/${n}.js`));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json; charset=utf-8',
};
// Letters, digits, dash, underscore, and inner dots. Excludes "..", drive letters, streams, and trailing dots.
const SEGMENT = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/;

/** Returns { path, type } inside srcRoot, or null when the URL is not allowed. */
export function resolveAppFile(url, srcRoot) {
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== APP_HOST) return null;
  // Names never need escaping, so any percent sign fails the segment check without being decoded.
  const segments = parsed.pathname.slice(1).split('/');
  if (!segments.every((s) => SEGMENT.test(s))) return null;
  const relative = segments.join('/');
  if (!CORE.has(relative) && !FOLDERS.some((f) => relative.startsWith(f))) return null;
  const type = TYPES[extname(relative)];
  return type ? { path: join(srcRoot, ...segments), type } : null;
}

/** True for a message from the top frame of our own window. */
export function isTrustedSender(event, webContents) {
  const frame = event?.senderFrame;
  if (!frame || !webContents || event.sender !== webContents || frame !== webContents.mainFrame) return false;
  try {
    const { protocol, host } = new URL(frame.url);
    return protocol === `${APP_SCHEME}:` && host === APP_HOST;
  } catch { return false; }
}
