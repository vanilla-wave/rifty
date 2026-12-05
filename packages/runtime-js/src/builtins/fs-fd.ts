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
 * A store copy of `src` over `dst` that Node does by unlinking each file it overwrites. Held: the fds
 * on a file at or under `dst` whose counterpart in `src` is a file (a directory fd never). The copy's
 * outcome, never the files' content, says which lose their file: all held after a success; none after
 * a single file's store refusal (`VfsError`: one store call, one state, ADR-0576); all held after any
 * other failure (a tree stopped midway, a transport that did not answer: loud, never the new file).
 */
export function replacingFiles(src: string, dst: string, single: boolean, copy: () => void): void {
  const store = syncMirror();
  const held: FdRecord[] = [];
  const under = dst === '/' ? dst : `${dst}/`;
  // A file onto itself: Node refuses it (`ERR_FS_CP_EINVAL`), rifty's store rewrites the same bytes.
  if (src !== dst)
    for (const record of fdTable.values()) {
      if (record.replaced || (record.path !== dst && !record.path.startsWith(under))) continue;
      const from = record.path === dst ? src : joinPath(src, record.path.slice(under.length));
      if (store.statSyncOrNull(record.path)?.isFile && store.statSyncOrNull(from)?.isFile)
        held.push(record);
    }
  let applied = true;
  try {
    copy();
  } catch (error) {
    applied = !(single && error instanceof VfsError);
    throw error;
  } finally {
    if (applied) for (const record of held) record.replaced = true;
  }
}
