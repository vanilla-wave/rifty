/**
 * The file a descriptor opened, in the guest's fd table (`runtime-js/src/builtins/fs-fd.ts`, whose record is a
 * path): the store's `ino`, kept over a rewrite and a rename. Node's descriptor is the file; rifty's reads and
 * writes whatever is at the path. Another file there means the descriptor lost its own, as when a `cp`
 * replaced it: `ENOENT` from then on, never the other file's bytes (`scripts/node-stream-core.mjs` puts the
 * two calls in; ADR-0576, compat isolate-host.md).
 */
import { syncMirror } from '@riftydev/vfs';

/** Of what is at `path`; `undefined`: nothing (one walk of the path: every call by descriptor asks). */
export function inodeOf(path: string): number | undefined {
  try {
    return syncMirror().statSync(path).metadata?.ino;
  } catch {
    return undefined;
  }
}

/** Another file at the path than the one opened; no file there is the store's own `ENOENT`. */
export function lostItsFile(record: { readonly path: string; readonly ino?: number }): boolean {
  const ino = inodeOf(record.path);
  return ino !== undefined && ino !== record.ino;
}
