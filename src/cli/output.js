// Writes a finished file in one step, so an interrupted run never leaves a partial one.
import { randomUUID } from 'node:crypto';
import { link, lstat, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

export class OutputError extends Error {}

const REASONS = {
  ENOENT: 'the folder does not exist', ENOTDIR: 'the folder does not exist', EACCES: 'access was denied', EROFS: 'the location is read-only',
  EPERM: 'access was denied, or the file is open in another program', EBUSY: 'the file is open in another program', ENOSPC: 'the disk is full',
};
const fail = (path, error) => new OutputError(`Could not write ${path}: ${REASONS[error.code] ?? error.code ?? 'unknown error'}.`, { cause: error });
const exists = (path) => new OutputError(`${path} already exists. Add --force to replace it.`);

/** Windows would silently write these to a device, a hidden stream, or a file that is hard to delete. */
export function checkName(path, platform = process.platform) {
  if (/[\\/]$/.test(path)) throw new OutputError(`${path} is a folder. Give a file name.`);
  if (platform !== 'win32') return;
  const parts = path.replace(/^[a-z]:/i, '').split(/[\\/]/).filter((p) => p && p !== '.' && p !== '..');
  if (parts.some((p) => /[<>:"|?*\u0000-\u001f]|[. ]$/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p))) throw new OutputError(`${path} is not a valid file name on Windows.`);
}

export async function checkOutput(path, force) {
  checkName(path);
  let info;
  try { info = await lstat(resolve(path)); } catch (error) {
    if (error.code === 'ENOENT') return;
    throw fail(path, error);
  }
  if (info.isDirectory()) throw new OutputError(`${path} is a folder. Give a file name.`);
  if (!force) throw exists(path);
}

export async function writeOutput(path, text, force) {
  await checkOutput(path, force);
  const target = resolve(path);
  const temp = join(dirname(target), `.${basename(target)}.${randomUUID().slice(0, 8)}.tmp`);
  try {
    await writeFile(temp, text, { flag: 'wx' });
    if (!force) {
      // A hard link fails if the target appeared meanwhile. Some drives lack hard links; use rename there.
      try { return await link(temp, target); } catch (error) {
        if (error.code === 'EEXIST') throw exists(path);
        await checkOutput(path, force);
      }
    }
    await rename(temp, target);
  } catch (error) {
    throw error instanceof OutputError ? error : fail(path, error);
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}
