// Quick parts of the checks in docs/VERIFICATION.md. The full ones are in scripts/verify-promises.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readInstaller, reviewInstaller } from '../scripts/verify/installer.js';
import { PROJECT, readNetLog } from '../scripts/verify/lib.js';

async function inFolder(check) {
  const folder = mkdtempSync(join(tmpdir(), 'usagewell-promise-'));
  try { await check(folder); } finally { rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}

test('ccusage is checked before every run, not only the first', { skip: process.platform !== 'win32' }, () => inFolder(async (folder) => {
  for (const part of ['src', 'package.json', 'node_modules/ccusage', 'node_modules/@ccusage']) cpSync(join(PROJECT, part), join(folder, part), { recursive: true, dereference: true });
  const { runCcusage } = await import(pathToFileURL(join(folder, 'src/core/ccusage.js')).href);
  const env = { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, USERPROFILE: folder, HOME: folder };
  await runCcusage(['daily'], { env, timezone: 'UTC' });
  const engine = join(folder, 'node_modules/@ccusage/ccusage-win32-x64/bin/ccusage.exe'), original = readFileSync(engine), sameSize = Buffer.from(original);
  sameSize[sameSize.indexOf('This program cannot')] ^= 0x20;
  for (const changed of [sameSize, Buffer.concat([original, Buffer.from([0])])]) {
    renameSync(engine, `${engine}.${changed.length}.old`); // Windows can still hold a program that just ran, so it is replaced, not written over.
    writeFileSync(engine, changed);
    await assert.rejects(runCcusage(['daily'], { env, timezone: 'UTC' }), { code: 'ENGINE_MODIFIED' });
  }
}));

test('the desktop app does not search the local network for proxy settings', () => {
  assert.ok(readFileSync(join(PROJECT, 'src/desktop/main.js'), 'utf8').includes("appendSwitch('no-proxy-server')"), "main.js needs app.commandLine.appendSwitch('no-proxy-server')");
});

test('the network log reader finds requests, lookups, connections, and proxy searches', () => inFolder((folder) => {
  const file = join(folder, 'log.json'), names = ['URL_REQUEST_START_JOB', 'HOST_RESOLVER_MANAGER_REQUEST', 'TCP_CONNECT_ATTEMPT', 'WPAD_DHCP_WIN_FETCH'];
  const events = [{ type: 0, params: { url: 'https://example.invalid/' } }, { type: 0, params: { url: 'app://usagewell/x' } }, { type: 1, params: { host: 'example.invalid:443' } }, { type: 2, params: { address: '192.0.2.1:443' } }, { type: 3 }];
  const head = `{"constants":${JSON.stringify({ logEventTypes: Object.fromEntries(names.map((n, i) => [n, i])) })},\n"events": [\n${events.map((e) => JSON.stringify(e)).join(',\n')}`;
  for (const end of [']}', ',\n']) { // Closed normally, and cut off.
    writeFileSync(file, head + end);
    assert.deepEqual(readNetLog(file), { events: 5, requests: ['https://example.invalid/'], lookups: ['example.invalid:443'], connections: ['connect 192.0.2.1:443'], proxySearch: true });
  }
  assert.equal(readNetLog(join(folder, 'missing.json')), null);
}));

test('the installer reader refuses other files, and the checks refuse wrong use', () => {
  assert.throws(() => readInstaller(join(PROJECT, 'package.json')), /not an NSIS setup/);
  for (const args of [[], ['3'], ['4', '5'], ['4', '--nonsense']]) assert.equal(spawnSync(process.execPath, [join(PROJECT, 'scripts/verify-promises.js'), ...args]).status, 2, args.join(' '));
});

test('the installer review follows variables to the place that is really deleted or written', () => {
  const brand = { name: 'P', cli: 'p', id: 'id-1', menuFolder: 'Own menu' }, keys = ['HKCU\\Software\\k'], ours = '$SMPROGRAMS\\Own menu\\P.lnk';
  const set = (value) => ({ kind: 'set', target: '$var1', value }), remove = { kind: 'delete file', target: '$var1' };
  const bad = (...steps) => reviewInstaller(steps, 'removal', brand, keys).lines.filter(([, , detail]) => detail !== 'none found' && detail).length;
  assert.equal(bad(set('$SMPROGRAMS\\P.lnk'), set(ours), remove), 0);
  for (const last of ['$SMPROGRAMS\\P.lnk', undefined, '$SMPROGRAMS\\Own menu\\..\\P.lnk']) assert.ok(bad(set(ours), set(last), remove) > 0, String(last));
  for (const kind of ['copy', 'move', 'create shortcut', 'extract']) {
    assert.equal(bad({ kind, target: '$INSTDIR\\a', value: '$INSTDIR\\b' }), 0, kind);
    for (const target of ['$DESKTOP\\P.lnk', '$TEMP\\a', '$INSTDIR\\..\\a']) assert.ok(bad({ kind, target, value: '$INSTDIR\\b' }) > 0, `${kind} ${target}`);
  }
  assert.ok(bad({ kind: 'move', target: '$INSTDIR\\a', value: '$SMPROGRAMS\\P.lnk' }) > 0);
});
