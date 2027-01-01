// Joins screenshots side by side, labeled Before and After: node scripts/compare.js <before> <after> <output>
// Give three PNG files, or three folders: then every PNG name that is in both folders is joined.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith('compare.js')) + 1).filter((a) => !a.startsWith('--'));

if (!process.versions.electron) {
  if (args.length !== 3 || !existsSync(args[0]) || !existsSync(args[1])) { console.error('Usage: node scripts/compare.js <before.png or folder> <after.png or folder> <output>'); process.exit(2); }
  const profile = mkdtempSync(join(tmpdir(), 'usagewell-compare-')), env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const { default: electron } = await import('electron');
  const result = spawnSync(electron, [`--user-data-dir=${profile}`, fileURLToPath(import.meta.url), ...args.map((a) => resolve(a))], { env, stdio: 'inherit' });
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { console.error(`Could not remove ${profile}`); }
  process.exitCode = result.status ?? 1;
} else {
  const { app, BrowserWindow } = await import('electron');
  app.whenReady().then(() => compare(BrowserWindow)).then(() => app.exit(0), (error) => { console.error(`FAIL ${error.stack ?? error}`); app.exit(1); });
}

async function compare(BrowserWindow) {
  const [before, after, out] = args;
  const folders = statSync(before).isDirectory();
  const names = folders ? readdirSync(before).filter((f) => f.endsWith('.png') && existsSync(join(after, f))) : [''];
  if (!names.length) throw new Error('The folders have no PNG name in common');
  const page = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } }).webContents;
  await page.loadURL('about:blank');
  for (const name of names) {
    const images = [before, after].map((p) => `data:image/png;base64,${readFileSync(join(p, name)).toString('base64')}`);
    const url = await page.executeJavaScript(`(${draw})(${JSON.stringify(images)})`);
    const file = join(out, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    console.log(file);
  }
}

/** Runs in the page. Keeps every pixel of both images; different sizes are aligned at the top. */
async function draw(sources) {
  const images = await Promise.all(sources.map(async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; }));
  const gap = 24, bar = Math.max(44, Math.round(images[0].width / 28)), canvas = document.createElement('canvas'), pen = canvas.getContext('2d');
  canvas.width = images[0].width + images[1].width + gap * 3;
  canvas.height = Math.max(...images.map((i) => i.height)) + bar + gap;
  pen.fillStyle = '#3a3f45';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.font = `600 ${Math.round(bar * 0.5)}px "Segoe UI", system-ui, sans-serif`;
  pen.textBaseline = 'middle';
  let x = gap;
  for (const [n, image] of images.entries()) {
    pen.fillStyle = '#ffffff';
    pen.fillText(['Before', 'After'][n], x, bar / 2);
    pen.drawImage(image, x, bar);
    x += image.width + gap;
  }
  return canvas.toDataURL('image/png');
}
