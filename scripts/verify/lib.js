// Shared parts of scripts/verify-promises.js: results, the work folder, the socket watcher, a local listener, and
// a driver for the desktop app. Nothing here contacts another computer: every address used is 127.0.0.1.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const PROJECT = resolve(fileURLToPath(import.meta.url), '../../..');
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// ---- Results ----
const counts = { PASS: 0, FAIL: 0, BLOCKED: 0 };
const say = (kind, text) => { if (kind in counts) counts[kind]++; console.log(`${kind.padEnd(8)}${text}`); };
/** `detail` is shown only on failure. */
export const check = (ok, text, detail = '') => { say(ok ? 'PASS' : 'FAIL', ok || !detail ? text : `${text}: ${detail}`); return Boolean(ok); };
export const info = (text) => say('INFO', text);
/** For something this computer did not allow, so that nothing is known about it. */
export const blocked = (text) => say('BLOCKED', text);
export function finish(name) {
  const code = counts.FAIL ? 1 : counts.BLOCKED ? 3 : 0;
  console.log(`\n${['HOLDS IN THIS CHECK', 'FAILED', '', 'INCOMPLETE'][code]}  promise ${name}: ${counts.PASS} passed, ${counts.FAIL} failed, ${counts.BLOCKED} blocked`);
  return code;
}

// ---- Work folder and processes ----
const running = new Set(), closers = [];
export let work;
export function openWork(parent) {
  if (parent) mkdirSync(parent, { recursive: true });
  work = mkdtempSync(join(resolve(parent ?? tmpdir()), 'usagewell-verify-'));
  mkdirSync(join(work, 'temp'));
  return work;
}
export async function cleanUp() {
  for (const close of closers) await close();
  for (const child of running) child.kill();
  for (let i = 0; i < 20 && running.size; i++) await wait(100);
  if (!work) return;
  try { rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); } catch (error) { info(`Could not remove ${work}: ${error.code}`); }
}
export const folder = (name) => { const path = join(work, name); mkdirSync(path, { recursive: true }); return path; };

/** The environment for everything started here: temporary files in the work folder, and never the real records. */
export function childEnv(home, extra = {}) {
  const env = { ...process.env, TEMP: join(work, 'temp'), TMP: join(work, 'temp'), USAGEWELL_DATA_HOME: home };
  for (const name of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'XDG_CACHE_HOME', 'NO_PROXY', 'no_proxy']) delete env[name];
  return { ...env, ...extra };
}
export function start(file, args, options) {
  const child = spawn(file, args, { windowsHide: true, ...options });
  running.add(child);
  child.done = new Promise((done) => {
    child.once('error', (error) => { running.delete(child); done({ code: null, error }); });
    child.once('close', (code) => { running.delete(child); done({ code }); });
  });
  return child;
}
/** Runs a program to its end. */
export async function run(file, args, { timeoutMs = 60_000, ...options } = {}) {
  const child = start(file, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
  child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
  const timer = setTimeout(() => child.kill(), timeoutMs);
  const { code, error } = await child.done;
  clearTimeout(timer);
  return { pid: child.pid, code, stdout, stderr: error ? String(error) : stderr };
}

/** The command-line tool of the source, or of a packaged app folder. */
export const cli = (app, args, { before = [], ...options } = {}) => node(app, [...before, app ? join(app, 'resources/app.asar/src/cli/main.js') : join(PROJECT, 'src/cli/main.js'), ...args], options);
/** Node.js: the one running this, or the one inside a packaged app. */
export const node = (app, args, options) => (app ? run(join(app, 'Usagewell.exe'), args, { ...options, env: { ...options.env, ELECTRON_RUN_AS_NODE: '1' } }) : run(process.execPath, args, options));

/**
 * Notes every use of the network by JavaScript code, whatever function it goes through, because Node.js reports each
 * name lookup, TCP, and UDP object it creates. `file` is loaded before the program.
 */
export function networkTrace() {
  const file = join(folder('control'), 'trace.cjs'), log = join(work, 'trace.txt');
  writeFileSync(file, `const { appendFileSync } = require('fs'); appendFileSync(${JSON.stringify(log)}, 'started\\n');
    require('async_hooks').createHook({ init(id, type) { if (/ADDRINFO|NAMEINFO|QUERYWRAP|TCP|UDP|TLS/.test(type)) appendFileSync(${JSON.stringify(log)}, type + '\\n'); } }).enable();`);
  return {
    file,
    /** What was used since the last call, or null when the trace did not run. */
    take() {
      if (!existsSync(log)) return null;
      const lines = readFileSync(log, 'utf8').split('\n').filter(Boolean); rmSync(log);
      return [...new Set(lines.filter((l) => l !== 'started'))];
    },
  };
}

/** Makes new invented records with the project's own script. */
export async function demoHome(name = 'home') {
  const home = join(work, name);
  const made = await run(process.execPath, [join(PROJECT, 'scripts/build-demo-home.js'), home], { env: childEnv('') });
  if (made.code !== 0) throw Object.assign(new Error(`the demo data could not be made: ${made.stderr.trim()}`), { blocked: /EPERM|EACCES/.test(made.stderr) });
  return home;
}

export function filesUnder(root, below = '') {
  return readdirSync(join(root, below), { withFileTypes: true }).flatMap((e) => {
    const name = below ? `${below}/${e.name}` : e.name;
    return e.isDirectory() ? filesUnder(root, name) : [name];
  });
}
export const hashes = (root) => new Map(filesUnder(root).map((f) => [f, sha256(readFileSync(join(root, f)))]));

// ---- Socket watcher ----
/** Watches this process and everything it starts. Returns null when the computer does not allow it. */
export async function watchSockets() {
  const env = { ...process.env, TEMP: join(work, 'temp'), TMP: join(work, 'temp') };
  delete env.PSModulePath; // From PowerShell 7 it breaks Windows PowerShell.
  const script = join(PROJECT, 'scripts/verify/watch-network.ps1').replaceAll("'", "''");
  // Read as text, so no script execution policy has to be changed.
  const child = start('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `& ([scriptblock]::Create([IO.File]::ReadAllText('${script}'))) -Root ${process.pid}`], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const events = [], levels = new Map();
  let errors = '', summary, ready;
  const isReady = new Promise((r) => { ready = r; });
  child.stdin.on('error', () => {});
  child.stderr.setEncoding('utf8').on('data', (d) => { errors += d; });
  createInterface({ input: child.stdout }).on('line', (line) => {
    let event; try { event = JSON.parse(line); } catch { return; }
    if (event.kind === 'ready') ready(true);
    else if (event.kind === 'summary') summary = event;
    else if (event.kind === 'level') levels.get(event.pid)?.(event.level);
    else events.push(event);
  });
  if (!await Promise.race([isReady, child.done.then(() => false), wait(30_000).then(() => false)])) {
    child.kill();
    blocked(`the socket watcher could not start (${errors.trim().split('\n')[0] || 'no answer'})`);
    return null;
  }
  const under = (pid) => {
    const pids = new Set([pid]);
    for (const e of events) if (e.kind === 'process' && pids.has(e.parent)) pids.add(e.pid);
    return pids;
  };
  const watcher = {
    /** Programs started below a process, and every socket any of them had. */
    async under(pid) {
      await wait(60); // One more round of the watcher.
      const pids = under(pid);
      return { programs: events.filter((e) => e.kind === 'process' && pids.has(e.pid)), sockets: events.filter((e) => e.kind !== 'process' && pids.has(e.pid)) };
    },
    level(pid) { return Promise.race([new Promise((r) => { levels.set(pid, r); child.stdin.write(`level ${pid}\n`); }), wait(3000).then(() => null)]); },
    async stop() { child.stdin.end(); await child.done; return summary; },
  };
  return watcher;
}
export const socketText = (s) => `${s.kind} ${s.local.replace(' ', ':')}${s.remote ? ` to ${s.remote.replace(' ', ':')}` : ''}${s.listening ? ' (listening)' : ''}`;

// ---- Local listener ----
/** Records everything that reaches it on this computer. As a proxy it refuses all requests, so nothing goes further. */
export async function openListener() {
  const hits = [], sockets = new Set(), tcp = { http: 0, spare: 0, turn: 0 }, udp = { webtransport: 0 };
  const track = (server, name) => server.on('connection', (s) => { tcp[name]++; sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {}); });
  const http = track(createServer((request, response) => {
    hits.push(`${request.method} ${request.url}`);
    if (/^[a-z]+:/i.test(request.url)) { response.writeHead(502); return response.end(); } // A request to pass on.
    response.writeHead(200, { 'content-type': /script|worker/.test(request.url) ? 'text/javascript' : 'text/html', 'access-control-allow-origin': '*' });
    response.end(/script|worker/.test(request.url) ? '' : '<!doctype html><title>Local listener</title><p>Local listener</p>');
  }), 'http');
  http.on('connect', (request, socket) => { hits.push(`CONNECT ${request.url}`); setTimeout(() => socket.end('HTTP/1.1 502 Refused\r\n\r\n'), 300); });
  http.on('upgrade', (request, socket) => { hits.push(`UPGRADE ${request.url}`); socket.destroy(); });
  const listen = (server) => new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => done(server.address().port)); });
  const udpPort = (name) => new Promise((done, fail) => {
    const s = createSocket('udp4'); s.once('error', fail); s.on('message', () => { udp[name]++; });
    s.bind(0, '127.0.0.1', () => { closers.push(() => new Promise((r) => s.close(r))); done(s.address().port); });
  });
  const servers = { http, spare: track(createTcpServer(), 'spare'), turn: track(createTcpServer(), 'turn') };
  const ports = { http: await listen(http), spare: await listen(servers.spare), turn: await listen(servers.turn), webtransport: await udpPort('webtransport') };
  closers.push(async () => { for (const s of sockets) s.destroy(); for (const s of Object.values(servers)) await new Promise((r) => s.close(r)); });
  const url = `http://127.0.0.1:${ports.http}`;
  return {
    hits, tcp, udp, ports, url,
    proxyEnv: Object.fromEntries(['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'].map((n) => [n, url])),
    /** Everything that arrived since the last call. */
    take() {
      const all = [...hits.splice(0), ...Object.entries({ ...tcp, ...udp }).filter(([, n]) => n).map(([name, n]) => `${name} x${n}`)];
      for (const counter of [tcp, udp]) for (const name of Object.keys(counter)) counter[name] = 0;
      return all;
    },
  };
}

// ---- Desktop app ----
/**
 * Starts the desktop app with a new empty profile and drives it over a private pipe, so the driver itself opens no
 * port. `app` is a packaged folder; without it `entry` is started with the Electron of the project.
 */
export async function openDesktop({ app, entry = PROJECT, env, args = [] }) {
  const profile = mkdtempSync(join(work, 'profile-')), log = join(profile, 'net-log.json');
  const program = app ? join(app, 'Usagewell.exe') : (await import('electron')).default;
  const child = start(program, [`--user-data-dir=${profile}`, '--remote-debugging-pipe', `--log-net-log=${log}`, ...args, ...(app ? [] : [entry])],
    { env, windowsHide: false, stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'] });
  let output = '', text = '', id = 0, session;
  const replies = new Map(), events = [];
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (d) => { output += d; });
  for (const stream of [child.stdio[3], child.stdio[4]]) stream.on('error', () => {});
  child.stdio[4].setEncoding('utf8').on('data', (d) => {
    const parts = (text + d).split('\0'); text = parts.pop();
    for (const message of parts.map((p) => JSON.parse(p))) {
      if (message.id) { replies.get(message.id)?.(message); replies.delete(message.id); } else events.push(message);
    }
  });
  const send = (method, params = {}, sessionId = session) => new Promise((done, fail) => {
    const mine = ++id, timer = setTimeout(() => fail(new Error(`${method} got no answer`)), 40_000);
    const end = (f, v) => { clearTimeout(timer); f(v); };
    child.done.then(() => end(fail, new Error(`the app ended during ${method}`)));
    replies.set(mine, (m) => (m.error ? end(fail, new Error(`${method}: ${m.error.message}`)) : end(done, m.result)));
    child.stdio[3].write(`${JSON.stringify({ id: mine, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
  });
  const targets = async () => (await send('Target.getTargets', {}, null)).targetInfos.filter((t) => t.type === 'page');
  const desktop = {
    pid: child.pid, profile, events, send, targets, output: () => output, ended: child.done,
    async attach() {
      // Not an ordinary failure: a sandbox that forbids windows or child processes looks like this.
      const closed = (why) => Object.assign(new Error(`the desktop app did not open (${why}). ${output.trim().slice(0, 300)}`), { blocked: true });
      let target;
      try { for (let i = 0; i < 200 && !(target = (await targets())[0]); i++) await wait(100); } catch (error) { throw closed(error.message); }
      if (!target) throw closed('no window');
      session = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, null)).sessionId;
      return this;
    },
    /** Runs code in the page, as the page itself. */
    async page(code) {
      const { result, exceptionDetails: bad } = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
      if (bad) throw new Error(bad.exception?.description ?? bad.text);
      return result.value;
    },
    async until(code, what) {
      for (let i = 0; i < 400; i++) { if (await this.page(`return Boolean(${code})`).catch(() => false)) return; await wait(100); }
      throw new Error(`waited too long for ${what}`);
    },
    /** Process ids of the browser part, by type, as Chromium itself gives them. */
    async processes(type) { return (await send('SystemInfo.getProcessInfo', {}, null)).processInfo.filter((p) => p.type === type).map((p) => p.id); },
    loaded() { return this.until("document.querySelector('main[aria-busy=false]')", 'the usage figures'); },
    /** Closes the app and returns what its network log says about other computers. */
    async close() {
      send('Browser.close', {}, null).catch(() => {});
      if (!await Promise.race([child.done.then(() => true), wait(10_000)])) child.kill();
      await child.done;
      return readNetLog(log);
    },
  };
  return desktop;
}

/** Requests, name lookups, and socket connections in a Chromium network log. */
export function readNetLog(path) {
  if (!existsSync(path)) return null;
  const text = readFileSync(path, 'utf8').trimEnd();
  let data;
  try { data = JSON.parse(text); } catch { data = JSON.parse(`${text.replace(/,\s*$/, '')}]}`); } // The app ended without closing it.
  const { constants, events } = data;
  const names = new Map(Object.entries(constants.logEventTypes).map(([name, n]) => [n, name]));
  const found = { events: events.length, requests: new Set(), lookups: new Set(), connections: new Set(), proxySearch: false };
  for (const { type, params = {} } of events) {
    const name = names.get(type);
    if (name === 'URL_REQUEST_START_JOB' && /^(?:https?|wss?|ftp):/i.test(params.url)) found.requests.add(params.url);
    else if (/^HOST_RESOLVER_MANAGER_(?:REQUEST|JOB)$/.test(name) && params.host) found.lookups.add(params.host);
    else if (/^(?:TCP_CONNECT_ATTEMPT|UDP_CONNECT|SOCKET_CONNECT)$/.test(name) && params.address) found.connections.add(`${name.startsWith('UDP') ? 'udp' : 'connect'} ${params.address}`);
    else if (/^WPAD_|^PAC_FILE_DECIDER/.test(name)) found.proxySearch = true;
  }
  return Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v instanceof Set ? [...v] : v]));
}

/** The packaged app folder to test, or null with a BLOCKED line. */
export function packagedApp(given) {
  const app = resolve(given ?? join(PROJECT, 'dist/win-unpacked'));
  if (existsSync(join(app, 'Usagewell.exe'))) return app;
  blocked(`no packaged app at ${app}; give its folder with --app`);
  return null;
}
export { existsSync, join, readFileSync, statSync, writeFileSync };
