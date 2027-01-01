import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/** Write beside the target, then rename, so readers never see a partial file. */
export async function writeAtomic(path, text) {
  const temporary = join(dirname(path), `.${basename(path)}.${randomUUID().slice(0, 8)}.tmp`);
  try {
    await writeFile(temporary, text, { encoding: 'utf8', flag: 'wx' });
    for (let attempt = 0; ; attempt++) {
      try { return await rename(temporary, path); } catch (error) {
        // Windows reports these briefly while a scanner or indexer holds the old file.
        if (attempt === 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
        await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
      }
    }
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

const REASONS = {
  EACCES: 'You do not have permission to write there. Choose another folder.', EPERM: 'The file is open elsewhere or that folder is protected. Close it or choose another folder.',
  EBUSY: 'The file is open in another program. Close it and try again.', ENOSPC: 'The disk is full.', EROFS: 'That location is read-only.', ENOENT: 'That folder no longer exists.',
};
/** A message without the path. */
export const describeWriteError = (error) => REASONS[error?.code] ?? 'The file could not be written. Try another folder.';
