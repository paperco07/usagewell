import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launcherText } from '../build/launcher.js';
import installer from '../electron-builder.js';
import { BRAND } from '../src/core/brand.js';
import { writeAtomic } from '../src/desktop/lib/files.js';
import { APP_URL, isTrustedSender, resolveAppFile } from '../src/desktop/lib/paths.js';
import { cleanSettings, DEFAULTS, MAX_CARD_OPTIONS, SettingsStore } from '../src/desktop/lib/settings.js';
import { createSnapshotCache } from '../src/desktop/lib/snapshots.js';
import { copyText, MAX_CLIPBOARD_BYTES, parseClipboardText, parseSaveRequest, parseSnapshotRequest, safeFileName } from '../src/desktop/lib/validate.js';
import { formatTotalCost } from '../src/core/format.js';
import { formatShare, niceScale, periodKeys, select, shares, timeline } from '../src/desktop/renderer/model.js';

const root = resolve('src');
const temporary = async (t) => { const dir = await mkdtemp(join(tmpdir(), 'usagewell-test-')); t.after(() => rm(dir, { recursive: true, force: true })); return dir; };

test('protocol serves the renderer, cards, and only the pure core modules', () => {
  assert.deepEqual(resolveAppFile(APP_URL, root), { path: join(root, 'desktop', 'renderer', 'index.html'), type: 'text/html; charset=utf-8' });
  for (const p of ['cards/index.js', 'core/aggregate.js', 'core/format.js', 'core/catalog.js', 'core/export.js', 'core/brand.js', 'desktop/renderer/views/cards.css']) {
    assert.equal(resolveAppFile(`app://usagewell/${p}`, root)?.path, join(root, ...p.split('/')), p);
  }
});

test('protocol refuses everything else', () => {
  for (const url of [
    'app://usagewell/core/ccusage.js', 'app://usagewell/core/snapshot.js', 'app://usagewell/core/providers/index.js', 'app://usagewell/desktop/main.js',
    'app://usagewell/desktop/preload.cjs', 'app://usagewell/desktop/lib/settings.js', 'app://usagewell/../package.json', 'app://usagewell/desktop/renderer/../main.js',
    'app://usagewell/cards/%2e%2e/core/ccusage.js', 'app://usagewell/cards/..%2fcore%2fccusage.js', 'app://usagewell/cards/..%5ccore%5cccusage.js', 'app://usagewell/cards\\..\\core\\ccusage.js',
    'app://usagewell/desktop/renderer/', 'app://usagewell/desktop/renderer//app.js', 'app://usagewell/desktop/renderer/.hidden.js', 'app://usagewell/desktop/renderer/app.js.',
    'app://usagewell/desktop/renderer/app.js:stream', 'app://usagewell/desktop/renderer/C:/Windows/win.ini', 'app://usagewell/cards/index.js%00.css', 'app://usagewell/cards/data.txt',
    'app://usagewell/CORE/ccusage.js', 'app://elsewhere/core/format.js', 'file:///C:/Windows/win.ini', 'https://example.com/core/format.js', 'nonsense', '',
  ]) assert.equal(resolveAppFile(url, root), null, url);
});

test('messages are accepted only from the top frame of our page', () => {
  const mainFrame = { url: APP_URL }, contents = { mainFrame };
  assert.equal(isTrustedSender({ sender: contents, senderFrame: mainFrame }, contents), true);
  assert.equal(isTrustedSender({ sender: contents, senderFrame: { url: APP_URL } }, contents), false);
  assert.equal(isTrustedSender({ sender: { mainFrame }, senderFrame: mainFrame }, contents), false);
  assert.equal(isTrustedSender({ sender: contents, senderFrame: null }, contents), false);
  assert.equal(isTrustedSender({ sender: contents, senderFrame: mainFrame }, undefined), false);
  for (const url of ['https://example.com/', 'app://usagewell.evil/', 'about:blank', '']) {
    const frame = { url }, other = { mainFrame: frame };
    assert.equal(isTrustedSender({ sender: other, senderFrame: frame }, other), false, url);
  }
});

test('settings keep known valid values only', () => {
  assert.deepEqual(cleanSettings({ theme: 'dark', range: '7d', period: 'weekly', cardOptions: { a: [1] }, extra: 1 }), { theme: 'dark', range: '7d', period: 'weekly', cardOptions: { a: [1] } });
  assert.deepEqual(cleanSettings({ theme: 'pink', range: 'toString', period: 7, cardOptions: [] }), {});
  assert.deepEqual(cleanSettings({ cardOptions: { a: 'x'.repeat(MAX_CARD_OPTIONS) } }), {});
  const loop = {}; loop.self = loop;
  assert.deepEqual(cleanSettings({ cardOptions: loop }), {});
  for (const bad of [null, undefined, 'x', 5, [], new Map()]) assert.deepEqual(cleanSettings(bad), {});
});

test('settings persist, merge, and survive a corrupt file', async (t) => {
  const dir = await temporary(t), path = join(dir, 'nested', 'settings.json');
  const store = new SettingsStore(path);
  assert.deepEqual(await store.get(), DEFAULTS);
  await Promise.all([store.set({ theme: 'dark' }), store.set({ range: '90d' }), store.set({ range: 'all', junk: true })]);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { version: 1, ...DEFAULTS, theme: 'dark', range: 'all' });
  assert.equal((await new SettingsStore(path).get()).theme, 'dark');
  assert.deepEqual(await readdir(join(dir, 'nested')), ['settings.json']);
  await writeFile(path, '{"theme":"dark"');
  const recovered = new SettingsStore(path);
  assert.deepEqual(await recovered.get(), DEFAULTS);
  await recovered.set({ theme: 'light' });
  assert.equal(JSON.parse(await readFile(path, 'utf8')).theme, 'light');
});

test('flush waits for every pending write, even after a failed one', async (t) => {
  const dir = await temporary(t), path = join(dir, 's.json'), store = new SettingsStore(path);
  await store.get();
  store.set({ theme: 'dark' });
  store.set({ cardOptions: { title: 'last' } });
  await store.flush();
  assert.equal(JSON.parse(await readFile(path, 'utf8')).cardOptions.title, 'last');
  const broken = new SettingsStore(join(path, 'not-a-folder', 's.json'));
  await broken.get();
  broken.set({ theme: 'dark' }).catch(() => {});
  await broken.flush();
});

test('copying reports a failure that arrives later', async () => {
  const wrote = [];
  assert.deepEqual(await copyText({ writeText: async (x) => { wrote.push(x); } }, 'a'), { ok: true });
  assert.deepEqual(await copyText({ writeText: async () => { throw new Error('busy'); } }, 'a'), { ok: false });
  assert.deepEqual(await copyText({ writeText: async (x) => { wrote.push(x); } }, 5), { ok: false });
  assert.deepEqual(wrote, ['a']);
});

test('returned settings cannot change stored ones', async (t) => {
  const store = new SettingsStore(join(await temporary(t), 's.json'));
  const got = await store.get();
  got.cardOptions.x = 1;
  assert.deepEqual((await store.get()).cardOptions, {});
});

test('atomic write replaces a file and cleans up after failure', async (t) => {
  const dir = await temporary(t), path = join(dir, 'a.csv');
  await writeAtomic(path, 'one');
  await writeAtomic(path, 'two');
  assert.equal(await readFile(path, 'utf8'), 'two');
  await assert.rejects(writeAtomic(join(dir, 'missing', 'a.csv'), 'x'), { code: 'ENOENT' });
  assert.deepEqual(await readdir(dir), ['a.csv']);
});

test('save requests are validated', () => {
  const ok = parseSaveRequest({ kind: 'csv', suggestedName: 'usage.csv', content: 'a' });
  assert.equal(ok.name, 'usage.csv');
  assert.deepEqual(ok.filter.extensions, ['csv']);
  for (const bad of [undefined, null, 'x', [], { kind: 'exe', suggestedName: 'a', content: 'x' }, { kind: 'toString', suggestedName: 'a', content: 'x' }, { kind: 'csv', suggestedName: 5, content: 'x' },
    { kind: 'csv', suggestedName: 'a'.repeat(256), content: 'x' }, { kind: 'csv', suggestedName: 'a', content: '' }, { kind: 'csv', suggestedName: 'a', content: {} }]) assert.throws(() => parseSaveRequest(bad));
  assert.throws(() => parseSaveRequest({ kind: 'csv', suggestedName: 'a', content: 'x'.repeat(64 * 1024 * 1024 + 1) }), /too large/);
});

test('suggested file names cannot carry a path, a device name, or another extension', () => {
  assert.equal(safeFileName('..\\..\\Startup\\run.csv', 'csv'), 'run.csv');
  assert.equal(safeFileName('/etc/passwd', 'json'), 'passwd.json');
  assert.equal(safeFileName('card.exe', 'svg'), 'card.exe.svg');
  assert.equal(safeFileName('a:b*c?.svg', 'svg'), 'a-b-c-.svg');
  assert.equal(safeFileName('Résumé.csv', 'csv'), 'Résumé.csv');
  for (const name of ['', '..', 'CON', 'con.csv', 'lpt1.txt']) assert.equal(safeFileName(name, 'csv'), 'usagewell.csv', name);
});

test('snapshot and clipboard arguments are validated', () => {
  assert.deepEqual(parseSnapshotRequest(undefined), { refresh: false });
  assert.deepEqual(parseSnapshotRequest({ refresh: true }), { refresh: true });
  for (const bad of [5, 'x', [], { refresh: 'yes' }]) assert.throws(() => parseSnapshotRequest(bad));
  assert.equal(parseClipboardText('![card](x)'), '![card](x)');
  for (const bad of [undefined, 5, {}, 'é'.repeat(MAX_CLIPBOARD_BYTES / 2 + 1)]) assert.throws(() => parseClipboardText(bad));
});

test('snapshot cache shares one run and keeps the last good result', async () => {
  let runs = 0, fail = false;
  const get = createSnapshotCache(async () => { runs++; await new Promise((r) => setTimeout(r, 5)); if (fail) throw new Error('no'); return { run: runs }; }, (e) => ({ code: 'X', message: e.message }));
  const [a, b] = await Promise.all([get(), get({ refresh: true })]);
  assert.equal(runs, 1);
  assert.equal(a.snapshot, b.snapshot);
  assert.equal((await get()).snapshot.run, 1);
  assert.equal((await get({ refresh: true })).snapshot.run, 2);
  fail = true;
  assert.deepEqual(await get({ refresh: true }), { ok: false, error: { code: 'X', message: 'no' } });
  assert.equal((await get()).snapshot.run, 2);
});

const row = (date, source = 'claude', total = 10) => ({ date, source, model: 'm', vendor: 'V', input: total, output: 0, cacheRead: 0, cacheWrite: 0, other: 0, total, cost: 1, costStatus: 'priced' });

test('timeline includes periods without usage', () => {
  const days = timeline([row('2026-02-27'), row('2026-03-02', 'amp')], { period: 'daily', since: '2026-02-26', until: '2026-03-03' });
  assert.deepEqual(days.map((d) => [d.key, d.empty, d.total]), [['2026-02-26', true, 0], ['2026-02-27', false, 10], ['2026-02-28', true, 0], ['2026-03-01', true, 0], ['2026-03-02', false, 10], ['2026-03-03', true, 0]]);
  assert.deepEqual(Object.keys(days[4].series), ['other-tools']);
  assert.deepEqual(periodKeys('2025-11-15', '2026-02-01', 'monthly'), ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.deepEqual(periodKeys('2025-12-30', '2026-01-12', 'weekly'), ['2025-12-29', '2026-01-05', '2026-01-12']);
});

test('usage without a model name keeps its estimate, and usage without a cost has none', () => {
  const nameless = { ...row('2026-03-01', 'codex', 20), model: null, vendor: 'Unknown', cost: 2, costStatus: 'estimated' };
  const uncosted = { ...row('2026-03-02', 'codex', 5), model: 'x', cost: null, costStatus: 'unpriced' };
  const byModel = shares([row('2026-03-01'), nameless, uncosted], 'model');
  assert.deepEqual(byModel.map((m) => [m.key, formatTotalCost(m), m.estimatedPricing]), [[null, '$2.00', true], ['m', '$1.00', false], ['x', 'Unavailable', false]]);
  assert.deepEqual(shares([nameless, uncosted], 'vendor').map((v) => [v.key, formatTotalCost(v)]), [['Unknown', '$2.00'], ['V', 'Unavailable']]);
  const days = timeline([nameless, uncosted], { period: 'daily' });
  assert.deepEqual(days.map((d) => [d.empty, formatTotalCost(d), formatTotalCost(d.series.codex)]), [[false, '$2.00', '$2.00'], [false, 'Unavailable', 'Unavailable']]);
});

test('hiding every tool selects nothing instead of everything', () => {
  const snapshot = { today: '2026-03-02', rows: [row('2026-03-02'), row('2026-03-01', 'codex')], projectRows: [] };
  assert.equal(select(snapshot, { range: 'all' }).filter.sources, undefined);
  assert.equal(select(snapshot, { range: '7d' }).rows.length, 2);
  assert.deepEqual(select(snapshot, { range: 'all', hidden: new Set(['codex']) }).filter, { sources: ['claude'] });
  const none = select(snapshot, { range: 'all', hidden: new Set(['codex', 'claude']) });
  assert.equal(none.none, true);
  assert.deepEqual(none.rows, []);
});

test('axis and share text', () => {
  assert.deepEqual(niceScale(8.4e6), { max: 1e7, ticks: [0, 2.5e6, 5e6, 7.5e6, 1e7] });
  assert.deepEqual(niceScale(0), { max: 1, ticks: [0] });
  assert.equal(formatShare(0.9996), '>99.9%');
  assert.equal(formatShare(1), '100.0%');
  assert.equal(formatShare(0.0001), '<0.1%');
});

test('the command-line launcher starts the CLI and carries the mark setup looks for', async () => {
  const launcher = launcherText(BRAND), mark = /!define CLI_MARK "(.+)"/.exec(await readFile(new URL('../build/installer.nsh', import.meta.url), 'utf8'))[1];
  assert.ok(launcher.startsWith(mark.replace('${APP_PACKAGE_NAME}', BRAND.id)));
  assert.ok(launcher.includes(`ELECTRON_RUN_AS_NODE=1\r\n"%APP%\\${BRAND.name}.exe" "%APP%\\resources\\app.asar\\src\\cli\\main.js" %*`));
  assert.doesNotMatch(launcher, /[^\r]\n/, 'cmd needs Windows line endings');
});

test('names on the computer come from the internal id, and brand.js is the only source', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.name, BRAND.id);
  assert.equal(pkg.productName, undefined, 'it would become the settings folder name');
  assert.equal(pkg.version, BRAND.version);
  assert.equal(installer.appId, BRAND.id);
  // The first match is what !searchparse in installer.nsh uses, comments included.
  assert.equal(/cli: '(.*?)'/.exec(await readFile(new URL('../src/core/brand.js', import.meta.url), 'utf8'))[1], BRAND.cli);
  assert.equal(installer.nsis.menuCategory, BRAND.menuFolder);
  assert.match(BRAND.id, /^[a-z-]+-[0-9a-f]{8}$/);
  // These go into a batch file and file names unescaped.
  assert.match(BRAND.name, /^[A-Za-z0-9][A-Za-z0-9 .-]*$/);
  assert.match(BRAND.cli, /^[a-z][a-z0-9-]*$/);
});
