/** The realm's fd table. An fd is a path, an offset and its open mode: no open-file handle (ADR-0576). */
import { type FsSync, VfsError } from '@riftydev/vfs';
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
 * Run a store copy of `src` over `dst`; the fds whose files it overwrote lose them. Overwritten, also
 * by a copy that fails midway = the file holds its counterpart's bytes afterwards (the counterpart is a
 * file; a store that does not answer counts as overwritten: loud, never the new file).
 */
export function replacingFiles(src: string, dst: string, copy: () => void): void {
  const store = syncMirror();
  const held: [FdRecord, string][] = [];
  const under = dst === '/' ? dst : `${dst}/`;
  if (src !== dst)
    for (const record of fdTable.values()) {
      if (record.replaced || (record.path !== dst && !record.path.startsWith(under))) continue;
      const from = record.path === dst ? src : joinPath(src, record.path.slice(under.length));
      if (store.statSyncOrNull(from)?.isFile) held.push([record, from]);
    }
  try {
    copy();
  } finally {
    for (const [record, from] of held) record.replaced = overwritten(store, record.path, from);
  }
}

function overwritten(store: FsSync, path: string, from: string): boolean {
  try {
    const [now, source] = [store.readFileBytesSync(path), store.readFileBytesSync(from)];
    let i = now.length === source.length ? 0 : -1;
    while (i >= 0 && i < now.length && now[i] === source[i]) i++;
    return i === now.length;
  } catch {
    return true;
  }
}
