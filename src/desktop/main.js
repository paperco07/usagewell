import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, protocol, screen, session } from 'electron';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND } from '../core/brand.js';
import { redactHome } from '../core/ccusage.js';
import { collectSnapshot } from '../core/snapshot.js';
import { describeWriteError, writeAtomic } from './lib/files.js';
import { APP_SCHEME, APP_URL, isTrustedSender, resolveAppFile } from './lib/paths.js';
import { SettingsStore } from './lib/settings.js';
import { createSnapshotCache } from './lib/snapshots.js';
import { copyText, parseSaveRequest, parseSnapshotRequest } from './lib/validate.js';

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = dirname(here);

const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "connect-src 'none'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

let window = null;
if (process.platform === 'win32') app.setAppUserModelId(BRAND.id); // Matches appId in electron-builder.js.

protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true } }]);
// The app never needs the network. These also stop Chromium's own background requests.
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.commandLine.appendSwitch('no-proxy-server'); // Otherwise Chromium searches the local network for proxy settings at every start.

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  app.on('web-contents-created', (_event, contents) => {
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); // WebRTC ignores the request filter below.
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (e) => e.preventDefault());
    contents.on('will-frame-navigate', (e) => e.preventDefault());
    contents.on('will-attach-webview', (e) => e.preventDefault());
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.whenReady().then(start).catch((error) => {
    dialog.showErrorBox(`${BRAND.name} could not start`, redactHome(error.message));
    app.exit(1);
  });
}

async function start() {
  const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'));
  nativeTheme.themeSource = (await settings.get()).theme;
  lockDownSession(session.defaultSession);
  let flushed = false;
  app.on('before-quit', (event) => {
    if (flushed) return;
    event.preventDefault();
    settings.flush().then(() => { flushed = true; app.quit(); });
  });
  registerIpc(settings);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }])] },
    { role: 'windowMenu' },
  ]));
  createWindow();
  app.on('activate', () => { if (!window) createWindow(); });
}

function lockDownSession(ses) {
  ses.protocol.handle(APP_SCHEME, async (request) => {
    const file = request.method === 'GET' ? resolveAppFile(request.url, srcRoot) : null;
    try {
      if (!file) throw new Error('Not allowed');
      return new Response(await readFile(file.path), {
        headers: { 'content-type': file.type, 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' },
      });
    } catch { return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } }); }
  });
  const allowed = new Set([`${APP_SCHEME}:`, 'data:', 'blob:', ...(app.isPackaged ? [] : ['devtools:'])]);
  ses.webRequest.onBeforeRequest((details, done) => done({ cancel: !allowed.has(new URL(details.url).protocol) }));
  ses.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.on('will-download', (event) => event.preventDefault());
}

function createWindow() {
  // With strong display scaling the usable area can be smaller than the sizes we would like.
  const area = screen.getPrimaryDisplay().workAreaSize, fit = (w, h) => [Math.min(w, area.width), Math.min(h, area.height)];
  const [width, height] = fit(1360, 880), [minWidth, minHeight] = fit(900, 600);
  window = new BrowserWindow({
    width, height, minWidth, minHeight, show: false, title: BRAND.name,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#131715' : '#f4f6f4',
    webPreferences: {
      preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: false,
      devTools: !app.isPackaged,
      additionalArguments: [`--app-info=${encodeURIComponent(JSON.stringify({ name: BRAND.name, version: BRAND.version }))}`],
    },
  });
  if (process.platform !== 'darwin') window.setMenuBarVisibility(false); // Its shortcuts still work.
  window.once('ready-to-show', () => window?.show());
  window.on('closed', () => { window = null; });
  window.loadURL(APP_URL);
}

function registerIpc(settings) {
  const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event, window?.webContents)) throw new Error('Request refused');
    return fn(...args);
  });
  let step; // A failure names it too, because a quick failure can reach the page before the message about its step.
  const onStep = (id) => { step = id; if (window && !window.isDestroyed()) window.webContents.send('snapshot:step', id); };
  const getSnapshot = createSnapshotCache(() => { step = undefined; return collectSnapshot({ onStep }); }, (error) => ({
    step,
    code: typeof error?.code === 'string' ? error.code : 'UNEXPECTED',
    message: redactHome(error?.message ?? 'Usage records could not be read.'),
  }));

  handle('snapshot:get', (arg) => getSnapshot(parseSnapshotRequest(arg)));
  handle('settings:get', () => settings.get());
  handle('settings:set', async (patch) => {
    // The choice applies to this session even if the disk write fails.
    try { return await settings.set(patch); } finally { nativeTheme.themeSource = (await settings.get()).theme; }
  });
  handle('clipboard:write', (text) => copyText(clipboard, text));

  let saving = false;
  handle('file:save', async (arg) => {
    let request;
    try { request = parseSaveRequest(arg); } catch (error) { return { ok: false, saved: false, error: error.message }; }
    if (saving) return { ok: false, saved: false, error: 'Another save window is already open.' };
    saving = true;
    try {
      const { canceled, filePath } = await dialog.showSaveDialog(window, {
        defaultPath: join(app.getPath('downloads'), request.name), filters: [request.filter],
      });
      if (canceled || !filePath) return { ok: true, saved: false };
      await writeAtomic(filePath, request.content);
      return { ok: true, saved: true, fileName: basename(filePath) };
    } catch (error) {
      return { ok: false, saved: false, error: describeWriteError(error) };
    } finally { saving = false; }
  });
}
