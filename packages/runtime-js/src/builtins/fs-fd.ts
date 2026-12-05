/** The realm's fd table. An fd is a path, an offset and its open mode: no open-file handle (ADR-0576). */
import { VfsError } from '@riftydev/vfs';
import { withSyscall } from './fs-errors.ts';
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
 * without a filter: Node writes over existing files): only the latter. The copy's outcome, never the
 * files' content, says which lose their path: all held after a success; none after a refusal of one
 * file by the realm's own store (a `VfsError` that crossed no transport: one store call, one state,
 * ADR-0576); all held after any other failure (a tree stopped midway, a transport: the owner may have
 * applied it).
 */
export function replacingFiles(
  src: string,
  dst: string,
  { single, inPlace }: { single: boolean; inPlace: boolean },
  copy: () => void,
): void {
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
  let applied = true;
  try {
    copy();
  } catch (error) {
    applied = !(single && error instanceof VfsError && !transported.has(error));
    throw error;
  } finally {
    if (applied) for (const record of held) record.replaced = true;
  }
}

/** Errors that crossed a transport to the store's owner: it may have applied the call before failing. */
export const transported = new WeakSet<object>();
