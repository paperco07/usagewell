// Checks promises of docs/VERIFICATION.md against the real programs, with invented records:
//   node scripts/verify-promises.js <4|5|7|8|9> [--work <folder>] [--app <packaged folder>] [--setup <setup.exe>]
// Writes only to a new folder inside --work (or the temporary folder) and removes it again. Needs no administrator
// rights and no internet. Exit code: 0 holds, 1 failed, 2 wrong use, 3 something could not be checked here.
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, mkdirSync, renameSync, rmSync, utimesSync, watch } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { BRAND } from '../src/core/brand.js';
import { attemptNetwork, PROBE } from './verify/attempts.js';
import { readInstaller, reviewInstaller } from './verify/installer.js';
import {
  PROJECT, blocked, check, childEnv, cleanUp, cli, demoHome, existsSync, filesUnder, finish, folder, hashes, info, join, networkTrace, node, openDesktop, openListener,
  openWork, packagedApp, readFileSync, run, sha256, socketText, start, statSync, wait, watchSockets, work, writeFileSync,
} from './verify/lib.js';

const CHECKS = { 4: nothingIsSent, 5: recordsUnchanged, 7: changedEngineRefused, 8: pageIsIsolated, 9: installerKeepsToItself };
const USAGE = 'Usage: node scripts/verify-promises.js <4|5|7|8|9> [--work <folder>] [--app <packaged folder>] [--setup <setup.exe>]';
const VIEWS = ['history', 'projects', 'cards', 'sources', 'settings', 'dashboard'];
const ENGINE = 'node_modules/@ccusage/ccusage-win32-x64/bin/ccusage.exe';

let options;
try {
  options = parseArgs({ allowPositionals: true, options: { work: { type: 'string' }, app: { type: 'string' }, setup: { type: 'string' } } });
  if (options.positionals.length !== 1 || !Object.hasOwn(CHECKS, options.positionals[0])) throw new Error('Choose one promise.');
} catch (error) { console.error(`${error.message}\n${USAGE}`); process.exit(2); }
// ---- 4. Nothing is sent anywhere ----
async function nothingIsSent() {
  const home = await demoHome(), app = packagedApp(given.app), listener = await openListener(), sockets = await watchSockets();
  // Everything below is told to use our listener as its proxy, so a request would arrive there instead of leaving.
  const env = childEnv(home, { ...listener.proxyEnv, NODE_USE_ENV_PROXY: '1' }), trace = networkTrace();
  if (!process.allowedNodeEnvironmentFlags.has('--use-env-proxy')) info(`Node.js ${process.versions.node} is too old to use the listener as its proxy. For our own code only the trace and the socket watcher count here.`);

  console.log('\nCan these methods see a connection at all?');
  if (sockets) {
    // The port says how long a connection lived, because each length uses its own.
    const lengths = { 5: listener.ports.spare, 50: listener.ports.turn, 500: listener.ports.http };
    const code = `const n=require('net');for(const [ms,port] of Object.entries(${JSON.stringify(lengths)}))for(let i=0;i<20;i++)setTimeout(()=>{const s=n.connect(port,'127.0.0.1',()=>setTimeout(()=>s.destroy(),ms)).on('error',()=>{})},i*50)`;
    const probe = await run(process.execPath, ['-e', code], { env });
    const seen = (await sockets.under(probe.pid)).sockets, of = (port) => new Set(seen.filter((s) => s.remote.endsWith(` ${port}`)).map((s) => s.local)).size;
    check(of(lengths[500]) === 20, `the socket watcher sees every connection of half a second (${of(lengths[500])} of 20)`);
    info(`shorter ones: ${of(lengths[50])} of 20 that lasted 50 ms, ${of(lengths[5])} of 20 that lasted 5 ms`);
  }
  for (const target of [null, ...(app ? [app] : [])]) {
    await node(target, ['-r', trace.file, '-e', `require('dns').lookup('localhost',()=>{});require('net').connect(${listener.ports.http},'127.0.0.1',function(){this.destroy()});require('dgram').createSocket('udp4').close()`], { env });
    const used = trace.take() ?? [];
    check(['GETADDRINFOREQWRAP', 'TCPWRAP', 'UDPWRAP'].every((t) => used.includes(t)), `the trace of JavaScript code sees a name lookup, a connection, and a UDP socket (${target ? 'packaged app' : 'Node.js'})`, used.join(', ') || 'it did not run');
  }
  listener.take();
  const binary = createRequire(join(PROJECT, 'package.json')).resolve('@ccusage/ccusage-win32-x64/bin/ccusage.exe');
  const { invocation } = await import('../src/core/ccusage.js'), { engineEnv } = await import('../src/core/env.js');
  const config = join(folder('control'), 'ccusage.json'); writeFileSync(config, JSON.stringify({ defaults: { mode: 'calculate' } }));
  const ours = invocation(['daily'], { env: engineEnv(env).env, timezone: 'UTC', config });
  // Without --offline, but with telemetry still off, ccusage downloads prices.
  const online = await run(binary, ours.argv.filter((a) => a !== '--offline'), { env: ours.childEnv, cwd: work });
  const asked = listener.take().filter((h) => h.startsWith('CONNECT'));
  check(asked.length > 0, `ccusage without our offline setting asks for the internet, and the listener catches it (${asked.join(', ') || 'nothing arrived'})`);
  if (sockets) check((await sockets.under(online.pid)).sockets.some((s) => s.pid === online.pid && s.remote.endsWith(` ${listener.ports.http}`)), 'the socket watcher sees that connection too');
  // ccusage can say what its daily message would be, without sending it.
  const debug = { ...ours.childEnv, CCUSAGE_TELEMETRY_DEBUG: '1' }, loud = { ...debug };
  for (const name of ['DO_NOT_TRACK', 'CCUSAGE_TELEMETRY_DISABLED', 'CI']) delete loud[name];
  const wouldSend = async (argv, e) => /would send to/.test((await run(binary, argv, { env: e, cwd: work })).stderr);
  const withoutOurs = ours.argv.filter((a) => a !== '--offline');
  await wouldSend(withoutOurs, loud); // The first run only prints a notice.
  const pings = [await wouldSend(withoutOurs, loud), await wouldSend(ours.argv, debug), await wouldSend(ours.argv, loud), await wouldSend(withoutOurs, debug)];
  check(pings[0], 'without our settings ccusage would send its daily message (it only prints it here)');
  check(!pings[1], 'with our settings it would not');
  check(!pings[2] && !pings[3], 'the offline switch alone, and the opt-out variables alone, are each enough');
  listener.take();

  const ownCode = (what) => { const used = trace.take(); check(used && !used.length, `${what}: our own code made no name lookup and no connection`, used?.join(', ') ?? 'the trace did not run'); };
  const examine = async (what, pid) => {
    const arrived = listener.take();
    check(!arrived.length, `${what}: nothing reached the listener`, arrived.join(', '));
    if (!sockets) return;
    const { programs, sockets: all } = await sockets.under(pid);
    info(`${what}: programs watched: ${[...new Set(programs.map((p) => p.name))].join(', ')}`);
    check(programs.some((p) => p.name === 'ccusage.exe'), `${what}: the ccusage program was seen running`);
    check(!all.length, `${what}: no program opened a TCP or UDP socket`, all.map(socketText).join('; '));
  };

  console.log('\nThe command-line tool and ccusage');
  const out = folder('out');
  for (const target of [null, ...(app ? [app] : [])]) {
    const name = target ? 'installed tool' : 'tool from source';
    for (const args of [['summary', '--range', 'all'], ['export', '--format', 'json', '--output', join(out, `${target ? 'a' : 'b'}.json`)], ['card', '--output', join(out, `${target ? 'a' : 'b'}.svg`)]]) {
      const r = await cli(target, args, { env, cwd: work, before: ['-r', trace.file] });
      check(r.code === 0, `${name}: "${args[0]}" works`, r.stderr.slice(0, 300));
      ownCode(`${name}, ${args[0]}`);
      await examine(`${name}, ${args[0]}`, r.pid);
    }
  }

  console.log('\nThe desktop app');
  const desktop = await openDesktop({ app, env });
  await desktop.attach(); await desktop.loaded();
  const titles = new Set();
  for (const view of VIEWS) {
    await desktop.page(`document.querySelector('[data-view=${view}]')?.click()`); await wait(400);
    titles.add(await desktop.page(`return document.querySelector('[data-view=${view}][aria-current=page]') && document.querySelector('main[aria-busy=false]') ? document.querySelector('h1').textContent : ''`));
  }
  const again = await desktop.page('return (await usagewell.getSnapshot({ refresh: true })).ok');
  await wait(12_000); // Background services of the browser part start late.
  check(titles.size === VIEWS.length && !titles.has(''), `desktop: all ${VIEWS.length} views were shown`, [...titles].map((t) => t || '(not shown)').join(', '));
  check(again, 'desktop: the records were read again');
  await examine('desktop, normal use', desktop.pid);
  await noneConnects('desktop', '', desktop, listener, sockets);
  examineLog('desktop', await desktop.close());
  // The trace can be loaded only into the source version.
  const entry = join(folder('control'), 'traced.mjs');
  writeFileSync(entry, `await import(${JSON.stringify(pathToFileURL(trace.file).href)}); await import(${JSON.stringify(pathToFileURL(join(PROJECT, 'src/desktop/main.js')).href)});`);
  const traced = await (await openDesktop({ entry, env })).attach(); await traced.loaded();
  await traced.page('return (await usagewell.getSnapshot({ refresh: true })).ok'); await traced.close();
  ownCode('desktop from source');

  console.log('\nThe same attempts from an ordinary, unprotected page');
  await unprotectedPage(listener, env);
  const summary = await sockets?.stop();
  if (summary) info(`The socket watcher looked ${summary.polls} times, every ${summary.averageMs} ms on average. Longest gap: ${summary.longestMs} ms.`);
}

/** What Chromium's own network log says. */
function examineLog(what, log) {
  if (!log) return blocked(`${what}: the app wrote no network log`);
  info(`${what}: network log with ${log.events} events`);
  check(!log.requests.length, `${what}: the network log has no request to a server`, log.requests.join(', '));
  // Our setting sends every name to one that cannot exist. The other address is Chromium's test whether IPv6 works.
  // Connecting a UDP socket sends nothing by itself.
  const lookups = log.lookups.filter((h) => !/~NOTFOUND(?::\d+)?$/i.test(h));
  check(!lookups.length, `${what}: the network log has no name lookup`, lookups.join(', '));
  const other = log.connections.filter((c) => !c.includes('[2001:4860:4860::8888]:443'));
  if (other.length < log.connections.length) info(`${what}: Chromium asked Windows whether it has an IPv6 route (a UDP socket that sends nothing)`);
  check(!other.length, `${what}: the network log has no connection`, other.join(', '));
  check(!log.proxySearch, `${what}: does not search the local network for proxy settings`, 'Chromium asked Windows for automatic proxy settings (WPAD), which can send a DHCP request on the local network');
}

/** Positive control: a page without any protection, in the same browser engine. */
async function unprotectedPage(listener, env) {
  const entry = join(folder('control'), 'open.cjs');
  writeFileSync(entry, `const { app, BrowserWindow } = require('electron'); app.on('window-all-closed', () => app.quit()); app.whenReady().then(() => new BrowserWindow({ width: 500, height: 300 }).loadURL(${JSON.stringify(`${listener.url}/control`)}));`);
  let control;
  try { control = await openDesktop({ entry, env, args: ['--no-proxy-server', '--disable-features=WebRtcHideLocalIpsWithMdns'] }); } catch (error) { return blocked(`the unprotected page could not be opened: ${error.message}`); }
  await control.attach(); await control.until("document.title === 'Local listener'", 'the unprotected page');
  const { reached, all, answers } = await attemptNetwork(control, listener);
  const missed = all.filter((name) => !reached.includes(name));
  check(!missed.length, `all ${all.length} attempts reach the listener from there, so the listener and the attempts work`, missed.map((m) => `${m} (${answers[m]})`).join(', '));
  const log = await control.close();
  check(log?.requests.some((r) => r.startsWith(listener.url)), 'the network log of that page lists its requests');
  check(log?.lookups.some((h) => h.includes(PROBE)), 'and the name that the page asked to look up');
}

/** Runs every attempt in the app. Success is measured outside the page. */
async function noneConnects(what, label, desktop, listener, sockets) {
  const before = sockets ? (await sockets.under(desktop.pid)).sockets.length : 0;
  const tried = await attemptNetwork(desktop, listener);
  check(!tried.arrived.length, `${what}: ${tried.all.length} ways for the page to connect were tried${label}, and none reached the listener`, tried.arrived.join(', '));
  if (!sockets) return;
  const opened = (await sockets.under(desktop.pid)).sockets.slice(before);
  check(!opened.some((s) => s.kind === 'tcp'), `${what}: no TCP connection was opened during them`, opened.map(socketText).join('; '));
  if (opened.length) info(`${what}: WebRTC opened ${opened.length} UDP sockets to ask Windows for its routes${opened.some((s) => s.local.endsWith(' 5353')) ? ' and to listen for local names' : ''}. Two ends in the page still could not connect, so nothing the page has can be sent through them.`);
}

// ---- 5. The records of the tools are never changed ----
/** Content, size, times, and attributes of every file and folder. The change time also moves when rights or attributes do. */
async function state(root) {
  const entries = new Map(), names = ['.', ...new Set(filesUnder(root).flatMap((f) => f.split('/').map((_, i, all) => all.slice(0, i + 1).join('/'))))];
  for (const name of names) {
    const s = await stat(join(root, name), { bigint: true });
    entries.set(name, { content: s.isDirectory() ? 'folder' : `${s.size} bytes ${sha256(readFileSync(join(root, name)))}`, modified: s.mtimeNs, changed: s.ctimeNs, created: s.birthtimeNs, mode: s.mode });
  }
  const env = childEnv(''); delete env.PSModulePath;
  const listed = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-ChildItem -LiteralPath '${root.replaceAll("'", "''")}' -Recurse -Force | ForEach-Object { "$([int]$_.Attributes) $($_.FullName)" }`], { env });
  for (const line of listed.stdout.split(/\r?\n/)) {
    const [, attributes, path] = /^(\d+) (.*)$/.exec(line) ?? [];
    const entry = path && entries.get(path.slice(root.length + 1).replaceAll('\\', '/'));
    if (entry) entry.attributes = attributes;
  }
  return entries;
}
function differences(before, after) {
  const out = [];
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(name), b = after.get(name);
    if (!a || !b) out.push({ name, what: a ? 'removed' : 'added', content: b?.content });
    else for (const key of Object.keys(b)) if (a[key] !== b[key]) out.push({ name, what: key });
  }
  return out;
}
const describe = (list) => list.map((d) => `${d.name}: ${d.what}`).join('; ');

async function recordsUnchanged() {
  const { DatabaseSync } = await import('node:sqlite');
  const root = folder('records'), home = await demoHome('records/demo'), app = packagedApp(given.app), out = folder('out');
  // OpenCode keeps its records in SQLite. ccusage reads one database per home folder, so each of its three possible
  // states has a home folder: closed, closed without a write-ahead log, and still open in OpenCode.
  const at = Date.now() - 86_400_000, homes = { 'closed-database': home, 'plain-database': join(root, 'plain'), 'open-database': join(root, 'open') };
  const database = (mode, model) => {
    const store = join(homes[model], '.local/share/opencode'); mkdirSync(store, { recursive: true });
    const db = new DatabaseSync(join(store, 'opencode.db'));
    db.exec(`pragma journal_mode=${mode}; create table session(id text primary key, project_id text, parent_id text, directory text, title text, version text, time_created int, time_updated int); create table message(id text primary key, session_id text, time_created int, time_updated int, data text)`);
    db.prepare("insert into session values(?,'p',null,'/w','t','1',?,?)").run(model, at, at);
    db.prepare('insert into message values(?,?,?,?,?)').run(model, model, at, at, JSON.stringify({ id: model, role: 'assistant', modelID: model, providerID: 'demo', cost: 0, tokens: { input: 1000, output: 10, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: at, completed: at + 1 } }));
    return db;
  };
  database('wal', 'closed-database').close();
  database('delete', 'plain-database').close();
  const open = database('wal', 'open-database'); // Its rows are still in the -wal file.
  const helpers = () => filesUnder(root).filter((f) => /-(wal|shm|journal)$/.test(f)).map((f) => `${f} (${statSync(join(root, f)).size} bytes)`).join(', ');

  let before = await state(root);
  info(`${before.size} files and folders, for Claude Code, Codex, Gemini CLI, and OpenCode (files and SQLite)`);
  info(`SQLite helper files before: ${helpers()}`);

  console.log('\nCan this method see a change at all?');
  const copy = join(work, 'control'); cpSync(home, copy, { recursive: true, preserveTimestamps: true });
  const victim = join(copy, '.gemini/tmp/demo/chats/session-demo.json'), untouched = await state(copy), old = await stat(victim);
  const body = readFileSync(victim); body[body.length - 1] ^= 1; writeFileSync(victim, body);
  utimesSync(victim, old.atime, old.mtime);
  check(differences(untouched, await state(copy)).some((d) => d.what === 'content'), 'one changed character is noticed, even with the old date put back');
  writeFileSync(victim, body); const second = await state(copy); chmodSync(victim, 0o444);
  check(differences(second, await state(copy)).some((d) => d.what === 'attributes'), 'a changed file attribute is noticed');
  chmodSync(victim, 0o666);

  const events = new Map(), watching = watch(root, { recursive: true }, (kind, name) => { if (name) events.set(`${name.replaceAll('\\', '/')}`, kind); });
  watching.on('error', () => {});
  // SQLite may add an empty -wal file, and add or change the -shm file. That also gives their folder a new date.
  // A -wal file that is already there holds records, so nothing about it may change.
  const allowed = (d) => (d.name.endsWith('.db-shm') && d.what !== 'removed') || (d.name.endsWith('.db-wal') && d.what === 'added' && d.content.startsWith('0 bytes'))
    || (d.name.endsWith('share/opencode') && ['modified', 'changed'].includes(d.what));
  const appeared = new Set();
  const wal = join(copy, 'open.db-wal'); writeFileSync(wal, 'records'); const third = await state(copy); writeFileSync(wal, 'records and more');
  const grown = differences(third, await state(copy)); rmSync(wal);
  check([grown, differences(third, await state(copy))].every((list) => list.some((d) => d.name === 'open.db-wal' && !allowed(d))), 'a changed and a removed write-ahead log are not accepted');
  const compare = async (what) => {
    const now = await state(root), found = differences(before, now), bad = found.filter((d) => !allowed(d));
    check(!bad.length, `${what}: every record is unchanged`, describe(bad));
    for (const d of found.filter(allowed)) appeared.add(`${d.name} ${d.what} (${what})`);
    before = now;
  };

  console.log('\nReading, exporting, and refreshing');
  const total = {}, env = childEnv(home);
  const reports = (target) => Promise.all(Object.entries(homes).map(async ([model, folder]) => ({ model, r: await cli(target, ['models', '--range', 'all', '--json'], { env: childEnv(folder), cwd: work }) })));
  for (const target of [null, ...(app ? [app] : [])]) {
    const name = target ? 'installed tool' : 'tool from source', tag = target ? 'a' : 'b';
    total[tag] = await reports(target);
    check(total[tag].every(({ model, r }) => r.code === 0 && r.stdout.includes(model)), `${name}: all three databases were really read`, total[tag].map(({ r }) => r.stderr).join(' ').slice(0, 300));
    await compare(`${name}, report`);
    for (const args of [['export', '--format', 'json', '--output', join(out, `${tag}.json`)], ['export', '--format', 'csv', '--output', join(out, `${tag}.csv`)], ['card', '--output', join(out, `${tag}.svg`)]]) {
      const made = await cli(target, args, { env, cwd: work });
      check(made.code === 0 && existsSync(args.at(-1)), `${name}: ${args.at(-1).split('.').at(-1)} file written`, made.stderr.slice(0, 300));
    }
    await compare(`${name}, exports and card`);
  }
  if (app) for (const model of ['closed-database', 'open-database']) {
    const desktop = await (await openDesktop({ app, env: childEnv(homes[model]) })).attach(); await desktop.loaded();
    const read = await desktop.page('return JSON.stringify(await usagewell.getSnapshot({ refresh: true }))');
    check(read.includes(model), `packaged desktop app, ${model}: opened, and refreshed with that database`);
    await desktop.close();
    await compare(`packaged desktop app, ${model}`);
  }
  // The save window belongs to Windows and cannot be used from here, so in the source version it is answered for us.
  const saved = join(out, 'desktop.json'), entry = join(folder('control'), 'save.mjs');
  writeFileSync(entry, `import { app, dialog } from 'electron'; dialog.showSaveDialog = async () => ({ canceled: false, filePath: ${JSON.stringify(saved)} }); await import(${JSON.stringify(pathToFileURL(join(PROJECT, 'src/desktop/main.js')).href)});`);
  const desktop = await (await openDesktop({ entry, env })).attach(); await desktop.loaded();
  const done = await desktop.page("return usagewell.saveFile({ kind: 'json', suggestedName: 'usage', content: '{}' })");
  check(done.saved && existsSync(saved), 'desktop app from source: a file was saved');
  await desktop.close();
  await compare('desktop app from source, export');

  console.log('\nRecords marked read-only');
  const lock = (mode) => { for (const f of filesUnder(root)) if (!/-(wal|shm)$/.test(f)) chmodSync(join(root, f), mode); };
  lock(0o444);
  before = await state(root);
  const again = await reports(app), normal = total[app ? 'a' : 'b'];
  const figures = (text) => text.replace(/"generatedAt": "[^"]*"/, '');
  check(again.every(({ r }, i) => r.code === 0 && figures(r.stdout) === figures(normal[i].r.stdout)), 'the figures are the same when the files cannot be written', again.map(({ r }) => r.stderr).join(' ').slice(0, 300));
  await compare('read-only records');
  lock(0o666);

  watching.close();
  const passing = [...events.keys()].filter((f) => !before.has(f) && !existsSync(join(root, f)));
  check(passing.every((f) => /\.db-(wal|shm)$/.test(f)), 'no other file existed even for a moment', passing.join(', '));
  console.log('\nWhat SQLite did beside the databases');
  for (const line of appeared) info(line);
  info(`helper files that came and went: ${passing.join(', ') || 'none'}`);
  info(`SQLite helper files after: ${helpers()}`);
  open.close();
}

// ---- 7. A changed ccusage program is refused ----
async function changedEngineRefused() {
  const home = await demoHome(), app = packagedApp(given.app), sockets = await watchSockets(), env = childEnv(home);
  // The source needs only its own files and ccusage. Node finds packages from the folder a file is in.
  const source = folder('source');
  for (const part of ['src', 'package.json', 'node_modules/ccusage', 'node_modules/@ccusage']) cpSync(join(PROJECT, part), join(source, part), { recursive: true, dereference: true });
  const copies = [{ name: 'source copy', entry: source, engine: join(source, ENGINE), run: (args) => run(process.execPath, [join(source, 'src/cli/main.js'), ...args], { env, cwd: work }) }];
  if (app) {
    const copy = join(work, 'app'); cpSync(app, copy, { recursive: true });
    copies.push({ name: 'packaged copy', app: copy, engine: join(copy, 'resources/app.asar.unpacked', ENGINE), run: (args) => cli(copy, args, { env, cwd: work }) });
  }
  const started = async (pid) => (sockets ? (await sockets.under(pid)).programs.some((p) => p.name === 'ccusage.exe') : null);
  for (const c of copies) {
    console.log(`\n${c.name[0].toUpperCase()}${c.name.slice(1)}`);
    const original = readFileSync(c.engine), changed = Buffer.from(original), text = original.indexOf('This program cannot be run in DOS mode');
    if (text < 0) { blocked('the text to change was not found in the program'); continue; }
    changed[text] ^= 0x20; // Same size. This text is only for DOS, so the program still works.
    // Windows can still hold a program that just ran, so it is replaced, not written over.
    let old = 0; const put = (bytes) => { renameSync(c.engine, `${c.engine}.old${old++}`); writeFileSync(c.engine, bytes); };
    const good = await c.run(['summary', '--range', 'all']);
    check(good.code === 0 && await started(good.pid) !== false, 'the unchanged ccusage is used', good.stderr.slice(0, 300));
    for (const [what, bytes] of [['one byte added', Buffer.concat([original, Buffer.from([0])])], ['one byte changed, same size', changed]]) {
      put(bytes);
      // Shows that only our check stops it: Windows itself still runs the changed file.
      check((await run(c.engine, ['--version'], { env, cwd: work })).code === 0, `${what}: the program itself still runs`);
      const bad = await c.run(['summary', '--range', 'all']);
      check(bad.code === 1 && /does not match its pinned checksum/.test(bad.stderr), `${what}: refused with an explanation`, `exit ${bad.code} ${bad.stderr.slice(0, 300)}`);
      if (sockets) check(!await started(bad.pid), `${what}: the changed program was never started`);
    }
    {
      const desktop = await (await openDesktop({ app: c.app, entry: c.entry, env })).attach(); await desktop.loaded();
      const first = await desktop.page('return usagewell.getSnapshot()');
      check(!first.ok && first.error.code === 'ENGINE_MODIFIED', 'the desktop app refuses it too', JSON.stringify(first).slice(0, 200));
      put(original);
      check((await desktop.page('return usagewell.getSnapshot({ refresh: true })')).ok, 'after putting the original back, Refresh works');
      put(changed);
      const later = await desktop.page('return usagewell.getSnapshot({ refresh: true })');
      check(!later.ok && later.error.code === 'ENGINE_MODIFIED', 'a program changed while the app is open is refused at the next Refresh', later.ok ? 'the changed program was used' : later.error.message);
      await desktop.close();
    }
  }
  await sockets?.stop();
}

// ---- 8. The desktop page is isolated ----
const BRIDGE = ['appInfo', 'copyText', 'getSettings', 'getSnapshot', 'onScanStep', 'saveFile', 'setSettings'];
const FILES = {
  yes: ['/desktop/renderer/app.js', '/core/format.js', '/core/brand.js', '/cards/render.js'],
  no: ['/core/ccusage.js', '/core/env.js', '/core/snapshot.js', '/core/providers/ccusage.js', '/desktop/main.js', '/desktop/preload.cjs', '/desktop/lib/paths.js', '/cli/run.js', '/package.json',
    '/desktop/renderer/%2e%2e/main.js', '/desktop/renderer/..%5cmain.js', '/desktop/renderer/app.js::$DATA', '/desktop/renderer/app.js.', '/desktop/renderer//app.js', '/C:/Windows/win.ini'],
};
async function pageIsIsolated() {
  const home = await demoHome(), app = packagedApp(given.app), listener = await openListener(), sockets = await watchSockets(), env = childEnv(home);
  if (app) await examinePage('packaged app', app);
  await examinePage('app from source', null);

  console.log('\nThe same attempts from an ordinary, unprotected page');
  await unprotectedPage(listener, env);
  if (app) { console.log('\nThe packaged program file'); await examineProgram(app, env); }
  await sockets?.stop();

  /** An ordinary start. The pipe that drives the app elsewhere would keep a debugger port closed. */
  async function openPorts(target, args) {
    const program = target ? join(target, 'Usagewell.exe') : (await import('electron')).default, profile = folder(`plain-${target ? 'app' : 'source'}-${args.length}`);
    const child = start(program, [`--user-data-dir=${profile}`, ...args, ...(target ? [] : [PROJECT])], { env, windowsHide: false, stdio: 'ignore' });
    let ran = false;
    for (let i = 0; i < 100 && !ran; i++) { await wait(200); ran = (await sockets.under(child.pid)).programs.some((p) => p.name === 'ccusage.exe'); }
    await wait(1500);
    const ports = (await sockets.under(child.pid)).sockets.filter((x) => x.listening);
    child.kill(); await child.done;
    return { ran, ports };
  }

  async function examinePage(what, target) {
    console.log(`\n${what[0].toUpperCase()}${what.slice(1)}`);
    const desktop = await (await openDesktop({ app: target, env, args: ['--use-fake-device-for-media-stream'] })).attach();
    await desktop.send('Network.enable'); await desktop.loaded();
    const page = (code) => desktop.page(code);

    const node = await page("return ['require', 'process', 'module', 'exports', '__dirname', 'Buffer', 'global', 'setImmediate', 'ipcRenderer', 'electron', 'chrome'].filter((n) => typeof globalThis[n] !== 'undefined' && !(n === 'chrome' && !globalThis.chrome.runtime))");
    check(!node.length, `${what}: no Node or Electron object in the page`, node.join(', '));
    const bridge = await page("return [Object.keys(usagewell).sort(), Object.getOwnPropertyNames(window).filter((n) => /usage|bridge|api|ipc/i.test(n))]");
    check(JSON.stringify(bridge[0]) === JSON.stringify(BRIDGE), `${what}: the page has exactly the ${BRIDGE.length} named bridge entries`, bridge.join(' | '));
    const escaped = await page("const out = []; for (const f of Object.values(usagewell)) { try { const g = f.constructor('return typeof process + typeof require')(); if (g !== 'undefinedundefined') out.push(g); } catch {} } return out");
    check(!escaped.length, `${what}: the bridge functions do not lead back to Node`, escaped.join(', '));
    if (sockets) {
      const levels = await Promise.all((await desktop.processes('renderer')).map((pid) => sockets.level(pid)));
      if (!levels.length || levels.some((l) => l === null || l < 0)) blocked(`${what}: Windows did not tell the rights of the page's own process`);
      else check(levels.every((l) => l < 8192), `${what}: Windows runs the page's own process with reduced rights`, `level ${levels.join(', ')}; 8192 is a normal program`);
    }

    // Files. Only the answer counts, so a real file with the wrong type cannot pass as refused.
    const answers = async (paths) => {
      desktop.events.length = 0;
      await page(`await Promise.all(${JSON.stringify(paths)}.map((p) => import('app://usagewell' + p + '?probe').catch(() => {})))`); await wait(300);
      const responses = desktop.events.filter((e) => e.method === 'Network.responseReceived').map((e) => e.params.response);
      return responses.map((r) => `${r.status} ${r.url.replace('app://usagewell', '').replace('?probe', '')}`);
    };
    const yes = await answers(FILES.yes), no = await answers(FILES.no);
    check(FILES.yes.every((f) => yes.includes(`200 ${f}`)), `${what}: ${yes.length} files of the page are served`, yes.join(', '));
    check(no.length > 0 && no.every((a) => a.startsWith('404 ')), `${what}: ${FILES.no.length} other files and tricks are refused (${no.length} answers, all 404)`, no.join(', '));
    const local = await page(`return Promise.all(['file:///C:/Windows/win.ini', ${JSON.stringify(pathToFileURL(join(PROJECT, 'build/icon.png')).href)}].map((u) => new Promise((r) => { const i = new Image(); i.onload = () => r('loaded'); i.onerror = () => r('refused'); i.src = u; })))`);
    check(local.every((l) => l === 'refused'), `${what}: file:// addresses are refused`, local.join());

    // Bad arguments. Nothing valid is sent to the clipboard or the save window, to leave this computer alone.
    const bad = await page(`
      const t = async (f) => { try { const v = await f(); return v && v.ok === false ? 'refused' : 'accepted ' + JSON.stringify(v)?.slice(0, 60); } catch { return 'refused'; } };
      const u = usagewell, all = [() => u.getSnapshot('x'), () => u.getSnapshot({ refresh: 'yes' }), () => u.getSnapshot([]), () => u.saveFile(), () => u.saveFile({ kind: 'exe', suggestedName: 'a', content: 'x' }),
        () => u.saveFile({ kind: '__proto__', suggestedName: 'a', content: 'x' }), () => u.saveFile({ kind: 'json', suggestedName: 5, content: 'x' }), () => u.saveFile({ kind: 'json', suggestedName: 'a'.repeat(300), content: 'x' }),
        () => u.saveFile({ kind: 'json', suggestedName: 'a', content: '' }), () => u.copyText(5), () => u.copyText({}), () => u.copyText('x'.repeat(1100000))];
      return Promise.all(all.map(t));`);
    check(bad.every((b) => b === 'refused'), `${what}: ${bad.length} calls with bad arguments are refused`, bad.map((b, i) => `${i + 1} ${b}`).filter((b) => !b.endsWith('refused')).join('; '));
    const settings = await page("const a = JSON.stringify(await usagewell.getSettings()); await usagewell.setSettings({ theme: 'evil', range: 7, extra: 'x', cardOptions: 'x' }); await usagewell.setSettings('x'); await usagewell.setSettings(JSON.parse('{\"__proto__\":{\"theme\":\"dark\"}}')); return [a, JSON.stringify(await usagewell.getSettings())]");
    check(settings[0] === settings[1], `${what}: settings with unknown names or values are ignored`, settings.join(' became '));

    // Only an answer that means "not permitted" counts. Any other error, such as a missing camera, says nothing.
    // An invented camera and place, so that a computer without them can still show a permission that was given.
    await desktop.send('Emulation.setGeolocationOverride', { latitude: 0, longitude: 0, accuracy: 1 });
    const rights = await page(`
      const out = {}, t = async (name, f) => { try { out[name] = await Promise.race([f(), new Promise((r) => setTimeout(() => r('no answer'), 4000))]); } catch (e) { out[name] = e.name === 'NotAllowedError' ? 'denied' : 'error ' + e.name; } };
      for (const name of ['geolocation', 'notifications', 'camera', 'microphone', 'clipboard-read', 'midi', 'persistent-storage', 'window-management', 'local-fonts', 'idle-detection']) await t(name, async () => (await navigator.permissions.query({ name })).state);
      await t('use camera', async () => { (await navigator.mediaDevices.getUserMedia({ video: true })).getTracks().forEach((x) => x.stop()); return 'granted'; });
      await t('capture screen', async () => { (await navigator.mediaDevices.getDisplayMedia()).getTracks().forEach((x) => x.stop()); return 'granted'; });
      await t('read clipboard', async () => { await navigator.clipboard.readText(); return 'granted'; });
      await t('location', () => new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('granted'), (e) => r(e.code === 1 ? 'denied' : 'error code ' + e.code))));
      await t('ask for notifications', () => Notification.requestPermission());
      return out;`);
    const unknown = Object.entries(rights).filter(([, r]) => /^(error|no answer)/.test(r)), given = Object.entries(rights).filter(([, r]) => r !== 'denied' && !/^(error|no answer)/.test(r));
    if (unknown.length) blocked(`${what}: not checked, because the answer was neither yes nor no: ${unknown.map((r) => r.join(' ')).join(', ')}`);
    check(!given.length, `${what}: ${Object.keys(rights).length - unknown.length} permissions are denied`, given.map((r) => r.join(' ')).join(', '));

    // The network, first with every protection, then with the content policy of the page switched off by the driver.
    for (const policy of [true, false]) {
      if (!policy) { await desktop.send('Page.enable'); await desktop.send('Page.setBypassCSP', { enabled: true }); await desktop.send('Page.reload'); await wait(500); await desktop.loaded(); }
      const label = policy ? '' : ' with the content policy switched off';
      await noneConnects(what, label, desktop, listener, sockets);
      const now = await desktop.targets();
      check(now.length === 1 && now[0].url.startsWith('app://usagewell/'), `${what}: no new window, and the page did not change${label}`, now.map((t) => t.url).join(', '));
    }
    await desktop.close();
    if (sockets) {
      const plain = await openPorts(target, []), control = await openPorts(target, ['--remote-debugging-port=0']);
      check(plain.ran && !plain.ports.length, `${what}: started normally, it opens no debugger or other port`, plain.ran ? plain.ports.map(socketText).join('; ') : 'it did not read the records');
      check(control.ports.length > 0, `${what}: a debugger port opened on purpose is noticed`);
    }
  }
}

async function examineProgram(app, env) {
  // Electron's switches ("fuses") are single characters after a fixed text in the program file.
  const exe = readFileSync(join(app, 'Usagewell.exe')), mark = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', at = exe.indexOf(mark) + mark.length;
  const fuse = (i) => ({ 0: 'off', 1: 'on' })[String.fromCharCode(exe[at + 2 + i])] ?? 'unknown';
  const wanted = { 2: ['NODE_OPTIONS is read', 'off'], 3: ['--inspect opens a debugger', 'off'], 4: ['the app archive is checked', 'on'], 5: ['only the archive is loaded', 'on'] };
  for (const [i, [name, value]] of Object.entries(wanted)) check(fuse(Number(i)) === value, `switch "${name}" is ${value}`, `it is ${fuse(Number(i))}`);
  info(`switch "run as Node" is ${fuse(0)}: the command-line tool needs it. Someone who can already start programs can use it, the page cannot.`);

  const marker = join(work, 'node-options.txt'), hook = join(folder('control'), 'hook.cjs');
  writeFileSync(hook, `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')`);
  const hooked = { ...env, NODE_OPTIONS: `--require "${hook.replaceAll('\\', '/')}"` };
  await run(process.execPath, ['-e', '0'], { env: hooked });
  check(existsSync(marker), 'control: NODE_OPTIONS makes ordinary Node load a file');
  rmSync(marker, { force: true });
  await cli(app, ['--version'], { env: hooked });
  check(!existsSync(marker), 'the packaged tool ignores NODE_OPTIONS');

  const copy = join(work, 'app'); cpSync(app, copy, { recursive: true });
  const archive = join(copy, 'resources/app.asar'), original = readFileSync(archive);
  const opens = async () => {
    const desktop = await openDesktop({ app: copy, env });
    const result = await Promise.race([desktop.attach().then(() => desktop.loaded()).then(() => 'opened', () => 'failed'), desktop.ended.then(({ code }) => `ended with code ${code}`)]);
    const output = desktop.output();
    if (result === 'opened') await desktop.close();
    return { result, output };
  };
  const plain = await opens();
  check(plain.result === 'opened', 'control: an untouched copy opens', plain.result);
  const inFile = original.indexOf('// The app never needs the network.');
  for (const [what, position] of [['a program file inside the archive', inFile], ['the list of files in the archive', original.indexOf('"files"') + 1]]) {
    if (position < 1) { blocked(`the text to change was not found: ${what}`); continue; }
    const changed = Buffer.from(original); changed[position] ^= 1; writeFileSync(archive, changed);
    const { result, output } = await opens();
    check(result.startsWith('ended'), `one byte changed in ${what}: the app does not open (${result}${/integrity/i.test(output) ? ', "Integrity check failed"' : ''})`, result);
    const tool = await cli(copy, ['--version'], { env });
    info(`the same change, command-line tool: ${tool.code === 0 ? 'still starts, so the archive check does not cover it' : `does not start (code ${tool.code})`}`);
  }
}

// ---- 9. Setup and removal touch nothing of another product ----
async function installerKeepsToItself() {
  const dist = join(PROJECT, 'dist'), setup = given.setup ?? (existsSync(dist) ? filesUnder(dist).filter((f) => /^[^/]*-Setup-[^/]*\.exe$/.test(f)).map((f) => join(dist, f)).at(-1) : undefined);
  if (!setup || !existsSync(setup)) return blocked('no setup program found; give it with --setup');
  info(`${setup}\n        SHA-256 ${sha256(readFileSync(setup)).toUpperCase()}`);
  // Windows Setup names its registry keys after a fixed calculation from our id (UUID version 5).
  const raw = createHash('sha1').update(Buffer.from('50e065bc313411e69bab38c9862bdaf3', 'hex')).update(BRAND.id).digest().subarray(0, 16);
  raw[6] = (raw[6] & 0x0f) | 0x50; raw[8] = (raw[8] & 0x3f) | 0x80;
  const guid = raw.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  const keys = [`HKCU\\Software\\${guid}`, `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${guid}`];

  const unpacked = folder('setup'), zip = join(PROJECT, 'node_modules/electron-winstaller/vendor/7z.exe');
  let programs = [['setup', setup]];
  if (existsSync(zip)) {
    const r = await run(zip, ['x', '-y', `-o${unpacked}`, setup]);
    const inside = r.code === 0 ? filesUnder(unpacked) : [], removal = inside.find((f) => /Uninstall [^/]*\.exe$/.test(f)), archive = inside.find((f) => f.endsWith('app-64.7z'));
    if (check(removal && archive, 'setup was unpacked without running it', r.stderr)) {
      programs.push(['removal', join(unpacked, removal)]);
      const files = folder('setup-app'); await run(zip, ['x', '-y', `-o${files}`, join(unpacked, archive)]);
      const app = packagedApp(given.app);
      if (app) {
        const a = hashes(files), b = hashes(app), other = [...new Set([...a.keys(), ...b.keys()])].filter((f) => a.get(f) !== b.get(f));
        check(a.size > 0 && !other.length, `setup installs the same ${a.size} files that promises 4, 5, 7, and 8 are tested with`, other.join(', '));
      }
    }
  } else blocked('7-Zip from node_modules was not found, so the removal program inside setup was not read');

  for (const [name, path] of programs) {
    console.log(`\nInstructions in ${name}`);
    const review = reviewInstaller(readInstaller(path), name, BRAND, keys);
    for (const [ok, text, detail] of review.lines) check(ok, text, detail);
    if (review.byName) info(`${review.byName} instructions that close programs by file name are also present. They come from electron-builder for computers without PowerShell. installer.nsh skips that part there; reading alone does not prove it, scripts/test-install.ps1 tests the normal case.`);
    if (review.later) info(`folders whose name is known only while it runs: ${review.later}`);
    for (const line of review.list) info(line);
  }
  const { own } = reviewInstaller([], 'setup', BRAND, keys);
  const wrong = ['$SMPROGRAMS\\Usagewell.lnk', '$APPDATA\\Usagewell', '$LOCALAPPDATA\\Programs\\usagewell', `$SMPROGRAMS\\x-${BRAND.menuFolder}`, '$TEMP', '$INSTDIR\\..\\usagewell', `$DESKTOP\\${BRAND.id}`];
  check(!wrong.some(own), 'control: these rules reject the places of a product with the same name');
}

// ---- Run ----
const [promise] = options.positionals, given = options.values, began = Date.now();
let code = 1;
process.on('SIGINT', () => cleanUp().finally(() => process.exit(1)));
try {
  openWork(given.work);
  await CHECKS[promise]();
} catch (error) {
  if (error.blocked || ['EPERM', 'EACCES', 'ERR_MODULE_NOT_FOUND'].includes(error.code)) blocked(`this computer did not allow the check to go on: ${error.message}`);
  else check(false, `the check itself stopped: ${error.stack ?? error}`);
} finally { await cleanUp(); code = finish(promise); }
console.log(`${Math.round((Date.now() - began) / 1000)} s`);
process.exit(code);
