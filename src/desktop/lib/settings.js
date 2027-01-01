// Preferences in one small versioned JSON file. Unknown keys and invalid values are dropped.
import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PERIODS, RANGES } from '../../core/aggregate.js';
import { writeAtomic } from './files.js';

export const SETTINGS_VERSION = 1;
export const MAX_CARD_OPTIONS = 16 * 1024;
export const DEFAULTS = Object.freeze({ theme: 'system', range: '30d', period: 'daily', textSize: 'standard', cardOptions: {} });

export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));

const VALID = {
  theme: (v) => ['system', 'light', 'dark'].includes(v),
  range: (v) => typeof v === 'string' && Object.hasOwn(RANGES, v),
  period: (v) => PERIODS.includes(v),
  textSize: (v) => ['standard', 'large', 'larger'].includes(v),
  cardOptions: (v) => {
    if (!isPlainObject(v)) return false;
    try { return Buffer.byteLength(JSON.stringify(v)) <= MAX_CARD_OPTIONS; } catch { return false; }
  },
};

export function cleanSettings(input) {
  if (!isPlainObject(input)) return {};
  const out = {};
  for (const [key, valid] of Object.entries(VALID)) if (Object.hasOwn(input, key) && valid(input[key])) out[key] = input[key];
  // Copy through JSON so nothing but plain data is stored.
  return JSON.parse(JSON.stringify(out));
}

export class SettingsStore {
  #path; #values = null; #queue = Promise.resolve();
  constructor(path) { this.#path = path; }

  async get() {
    if (!this.#values) {
      let stored = {};
      try { stored = cleanSettings(JSON.parse(await readFile(this.#path, 'utf8'))); } catch { /* missing or corrupt: use defaults */ }
      this.#values ??= { ...DEFAULTS, ...stored };
    }
    return structuredClone(this.#values);
  }

  /** Resolves when everything set so far is on disk or has failed. */
  flush() { return this.#queue.catch(() => {}); }

  /** Changes run one after another, so the newest values reach the disk last. They apply to this session even if a write fails. */
  set(patch) {
    const task = this.#queue.catch(() => {}).then(async () => {
      await this.get();
      this.#values = { ...this.#values, ...cleanSettings(patch) };
      await mkdir(dirname(this.#path), { recursive: true });
      await writeAtomic(this.#path, JSON.stringify({ version: SETTINGS_VERSION, ...this.#values }, null, 2));
      return structuredClone(this.#values);
    });
    this.#queue = task;
    return task;
  }
}
