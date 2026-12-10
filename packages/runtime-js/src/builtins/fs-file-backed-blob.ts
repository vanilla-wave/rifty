import { rejected } from './fs-io-turn.ts';
/** `fs.openAsBlob`'s blob: Node reads it from the file, on the pool, so a realm can tell it apart. */
import { type PathLike, followedPath } from './fs-path.ts';
import { syncMirror } from './fs-sync-mirror.ts';

const PromisePrimordial = Promise;

let scope = <T>(build: () => T): T => build();

export function setFileBackedBlobScope(next: typeof scope): void {
  scope = next;
}

/**
 * Copied into a fresh ArrayBuffer-backed view: the VFS bytes may be SharedArrayBuffer-backed
 * (OPFS mode), which `Blob` cannot hold (Blob copies the bytes regardless). `globalThis.`: an
 * unbound `Blob` makes esbuild rename the isolate guest's `class Blob` (ADR-0578).
 */
export const fileBackedBlob = (bytes: Uint8Array, type: string): Blob =>
  scope(() => new globalThis.Blob([new Uint8Array(bytes)], { type }));

/**
 * `fs.openAsBlob(path[, options])` (v19.8): a path Node cannot open throws at the call. Eager read: not
 * Node's lazy file-backed Blob (a later change of the file leaves it readable; Node: `NotReadableError`;
 * a directory: Node opens it, its read rejects, rifty rejects here) — backlog
 * runtime-js/fs-open-as-blob-eager-read.
 */
export function openAsBlob(p: PathLike, options?: { type?: string }): Promise<Blob> {
  const refused = (make: (message: string) => Error) =>
    Object.assign(make('Unable to open file as blob'), { code: 'ERR_INVALID_ARG_VALUE' });
  let bytes: Uint8Array | null;
  try {
    const np = followedPath(p);
    bytes = syncMirror().statSync(np).isDirectory ? null : syncMirror().readFileBytesSync(np);
  } catch {
    // Node's C++ `THROW_ERR_INVALID_ARG_VALUE`, not the raw errno.
    throw refused((m) => new TypeError(m));
  }
  if (bytes === null) return rejected(refused((m) => new Error(m)));
  const blob = fileBackedBlob(bytes, options?.type ?? '');
  return new PromisePrimordial((resolve) => resolve(blob));
}
