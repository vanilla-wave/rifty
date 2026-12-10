import { type FsStat, type FsSync, VfsError } from '@riftydev/vfs';

/** `lstat` of `path`, `null` when absent. A store never follows a final link (ADR-0596). */
export function lstatOrNull(fs: FsSync, path: string): FsStat | null {
  try {
    return fs.lstatSync(path);
  } catch (error) {
    if (error instanceof VfsError && (error.code === 'ENOENT' || error.code === 'ENOTDIR'))
      return null;
    throw error;
  }
}

export type VfsEntryKind = 'file' | 'dir' | 'link';

/** The entry's own kind (an `lstat`). */
export function entryKind(stat: FsStat): VfsEntryKind {
  return stat.isSymbolicLink === true ? 'link' : stat.isDirectory ? 'dir' : 'file';
}
