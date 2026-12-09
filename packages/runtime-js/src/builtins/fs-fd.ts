/** The realm's fd table. An fd is a path, an offset and its open mode: no open-file handle (ADR-0576). */
import { VfsError } from '@riftydev/vfs';
import { invalidArgType, outOfRange } from '../internal/node-received.ts';
import { fsError, withSyscall } from './fs-errors.ts';
import { joinPath, syncMirror } from './fs-sync-mirror.ts';

export interface FdRecord {
  readonly path: string;
  readable: boolean;
  writable: boolean;
  append: boolean;
  position: number;
  /** A `cp` that unlinks in Node overwrote its file: the path names another file now. */
  replaced?: boolean;
}

export const fdTable = new Map<number, FdRecord>();

// Node attributes a bad-fd EBADF to the FAILING op's syscall ('read'/'write'/
// 'ftruncate'/'fstat'…), never a synthetic 'fd' (review 2026-07-05 handoff #3).
/** Node's JS `getValidatedFd`, thrown at the call (a closed `FileHandle`'s -1 included); its binding's texts for -1.5 or a bigint differ. */
export function validatedFd(fd: unknown): number {
  if (Object.is(fd, -0)) return 0;
  if (typeof fd !== 'number') throw invalidArgType('"fd" argument', 'of type number', fd);
  if (!Number.isInteger(fd)) throw outOfRange('fd', 'an integer', fd);
  if (fd < 0 || fd > 2147483647) throw outOfRange('fd', '>= 0 && <= 2147483647', fd);
  return fd;
}

export function getFd(fd: number, syscall: string): FdRecord {
  validatedFd(fd);
  const record = fdTable.get(fd);
  if (!record) throw fsError('EBADF', undefined, syscall);
  return record;
}

/** `op` on the fd's file; `ENOENT` once `cp` replaced it, as after an unlink. */
export function onFdFile<T>(record: FdRecord, syscall: string, op: (path: string) => T): T {
  return withSyscall(syscall, record.path, () => {
    if (record.replaced) throw new VfsError('ENOENT', record.path);
    return op(record.path);
  });
}

/**
 * A store copy of `src` over `dst`. Held: the fds at or under `dst` whose counterpart in `src` is a file
 * and whose path is not a directory — a file Node's `cp` unlinks first, or a path whose file the fd
 * already lost (unlinked, renamed away), where the copy makes a new one. `inPlace` (a `cpSync` tree
 * without a filter: Node writes over existing files): only the latter. Once the store is called every
 * held fd loses its path, permanently, whatever the store answers: no host can say what it applied.
 */
export function replacingFiles(src: string, dst: string, inPlace: boolean, copy: () => void): void {
  const store = syncMirror();
  const held: FdRecord[] = [];
  const under = dst === '/' ? dst : `${dst}/`;
  // A file onto itself: Node refuses it (`ERR_FS_CP_EINVAL`), rifty's store rewrites the same bytes.
  if (src !== dst)
    for (const record of fdTable.values()) {
      if (record.replaced || (record.path !== dst && !record.path.startsWith(under))) continue;
      const from = record.path === dst ? src : joinPath(src, record.path.slice(under.length));
      const at = store.statSyncOrNull(record.path);
      if ((inPlace ? at === null : !at?.isDirectory) && store.statSyncOrNull(from)?.isFile)
        held.push(record);
    }
  try {
    copy();
  } finally {
    for (const record of held) record.replaced = true;
  }
}
