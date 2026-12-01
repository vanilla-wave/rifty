/**
 * The file a descriptor opened, in the guest's fd table (`runtime-js/src/builtins/fs.ts`, whose record is a
 * path): the store's `ino`, kept over a rewrite and a rename. Node's descriptor is the file; rifty's reads
 * and writes whatever is at the path. Another file there is a named gap, not its bytes
 * (`scripts/node-stream-core.mjs` puts the two calls in; ADR-0576, compat isolate-host.md).
 */
import { NotImplementedError } from '@riftydev/io';
import { syncMirror } from '@riftydev/vfs';

/** Of what is at `path`; `undefined`: nothing (one walk of the path: every call by descriptor asks). */
export function inodeOf(path: string): number | undefined {
  try {
    return syncMirror().statSync(path).metadata?.ino;
  } catch {
    return undefined;
  }
}

/** No file at the path is the store's own `ENOENT`. */
export function assertOpenedFile(record: { readonly path: string; readonly ino?: number }): void {
  const ino = inodeOf(record.path);
  if (ino !== undefined && ino !== record.ino)
    throw new NotImplementedError(
      'isolate-host.fs.replaced-open-file',
      `${record.path} is not the file this descriptor opened: replaced by rename, or removed and made again; Node's descriptor keeps its file, rifty has no open-file handle (ADR-0576)`,
    );
}
