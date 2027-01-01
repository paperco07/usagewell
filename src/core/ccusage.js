// Runs the pinned ccusage binary. This is the only module that starts a process.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { OVERRIDES } from './env.js';

export const CCUSAGE_VERSION = '20.1.7';

// SHA-256 of the native binary in each @ccusage platform package at CCUSAGE_VERSION.
// Platforms without an entry are refused; add the hash when a platform is tested.
const BINARY_SHA256 = {
  'win32-x64': 'ee44c00de6d2639a5c5f04c7a26c485c3402b2f60ae17c2c920524eed1d19b4d',
};

// "calculate" prices tokens and ignores costs stored in records, so every figure is an
// API-equivalent estimate. An explicit file also keeps a user's own ccusage.json out.
const CONFIG = JSON.stringify({ defaults: { mode: 'calculate' } });

export class EngineError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'EngineError';
    this.code = code;
  }
}

/** Replaces the home folder with ~ in any letter case and slash style, including escaped slashes. */
export function redactHome(text, home = homedir(), label = '~') {
  const parts = home.split(/[\\/]+/).filter(Boolean);
  if (parts.length < (label === '~' ? 2 : 1) || (parts.length === 1 && /^[a-z]:$|^\.+$/i.test(parts[0]))) return String(text); // a drive or root is not a personal folder
  const lead = /^[\\/]/.test(home) ? '[\\\\/]+' : parts.length === 1 ? '(?<![\\p{L}\\p{N}_-])' : '';
  const pattern = lead + parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]+');
  return String(text).replace(new RegExp(`${pattern}(?![\\p{L}\\p{N}_-])`, 'giu'), label);
}

/** Messages are shown to the user, so they must not name the home folder or a data folder set by a variable. */
function cleanMessage(text, env) {
  const folders = OVERRIDES.flatMap((k) => (env[k] ?? '').split(',')).map((p) => p.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  return redactHome(folders.reduce((t, folder) => redactHome(t, folder, '(data folder)'), text), env.USERPROFILE || env.HOME || homedir());
}

/** Inside a packaged app, executables live beside the archive, not in it. */
export const unpackedPath = (path) => path.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked');

const missingEngine = (cause) => new EngineError('ENGINE_MISSING', 'The bundled ccusage engine is missing. Reinstall the app.', { cause });

export async function verifyBinary(path, expected) {
  const file = await readFile(path).catch((error) => { throw error.code === 'ENOENT' ? missingEngine(error) : error; }); // An antivirus program can remove it.
  const actual = createHash('sha256').update(file).digest('hex');
  if (actual !== expected) {
    throw new EngineError('ENGINE_MODIFIED', 'The bundled ccusage engine does not match its pinned checksum, so it was not started. Reinstall the app.');
  }
}

/** Arguments and environment for one report. Everything that keeps ccusage offline and silent is set here. */
export function invocation(args, { env, timezone, config }) {
  const argv = [...args, '--json', '--offline', '--no-color', '--config', config];
  if (timezone) argv.push('--timezone', timezone);
  // --offline and both variables below each disable ccusage's usage ping.
  const childEnv = { ...env, DO_NOT_TRACK: '1', CCUSAGE_TELEMETRY_DISABLED: '1' };
  // These would hide warnings or rename models.
  delete childEnv.LOG_LEVEL;
  delete childEnv.CCUSAGE_MODEL_ALIASES;
  return { argv, childEnv };
}

/** Checked before every run, because the file can change while the app stays open. */
async function verifiedBinary() {
  const target = `${process.platform}-${process.arch}`;
  const expected = BINARY_SHA256[target];
  if (!expected) throw new EngineError('UNSUPPORTED_PLATFORM', `No verified ccusage binary for ${target} yet.`);
  let path;
  try {
    path = createRequire(import.meta.url).resolve(`@ccusage/ccusage-${target}/bin/ccusage${process.platform === 'win32' ? '.exe' : ''}`);
  } catch (cause) {
    throw missingEngine(cause);
  }
  path = unpackedPath(path);
  await verifyBinary(path, expected);
  return path;
}

/**
 * Run one ccusage report and parse its JSON.
 * @returns {Promise<{ json: any, warnings: string[] }>}
 */
export async function runCcusage(args, { env = process.env, timezone, timeoutMs = 120_000, onStart } = {}) {
  const binary = await verifiedBinary();
  onStart?.(); // The program was checked and may run now.
  const dir = await mkdtemp(join(tmpdir(), 'usage-engine-'));
  try {
    const config = join(dir, 'ccusage.json');
    await writeFile(config, CONFIG);
    const { argv, childEnv } = invocation(args, { env, timezone, config });
    const { stdout, stderr } = await new Promise((resolve, reject) => {
      execFile(binary, argv, { cwd: dir, env: childEnv, windowsHide: true, timeout: timeoutMs, maxBuffer: 512 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (!error) return resolve({ stdout, stderr });
          const detail = cleanMessage(stderr || error.message, env).trim().slice(0, 500);
          reject(new EngineError(error.killed ? 'ENGINE_TIMEOUT' : 'ENGINE_FAILED',
            error.killed ? 'Reading usage records took too long and was stopped.' : `ccusage could not read usage records: ${detail}`, { cause: error }));
        });
    });
    let json;
    try { json = JSON.parse(stdout); } catch (cause) {
      throw new EngineError('ENGINE_OUTPUT', 'ccusage returned output that is not valid JSON.', { cause });
    }
    const warnings = cleanMessage(stderr, env)
      .split(/\r?\n/).map((l) => l.replace(/^\s*(WARN|INFO)\s+/, '').trim()).filter(Boolean);
    return { json, warnings };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
