/**
 * The fd members past `fs.ts`'s read/write/close (Node v24.16.0, Linux): `fsync`/`fdatasync`, `writev`/`readv`,
 * callback and Sync forms. `writev` is one positional store call of the joined bytes, as one `pwritev`;
 * `readv` one positional read spread over the buffers.
 */
import { NotImplementedError } from '@riftydev/io';
import { invalidArgType } from '../internal/node-received.ts';
import { kCustomPromisifyArgs } from '../internal/promisify-args.ts';
import { cbOf } from './fs-callback.ts';
import { withSyscall } from './fs-errors.ts';
import { readSync, writeSync } from './fs-fd-sync.ts';
import { getFd, validatedFd } from './fs-fd.ts';
import { ioTurn } from './fs-io-turn.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { runNodeCallback } from './process-lifecycle-events.ts';
import { byteLengthOf, bytesOf, isView } from './view-bytes.ts';
const { Uint8Array } = globalThis;
type Callback = (...args: unknown[]) => unknown;

/** The store's durability for the fd's file: `undefined` = durable now; a promise = later. */
function durability(fd: number, syscall: 'fsync' | 'fdatasync'): Promise<void> | undefined {
  const record = getFd(fd, syscall);
  // Not `onFdFile`: a file gone from the fd's path still syncs in Node; the store drains anyway.
  const later = withSyscall(syscall, record.path, () => syncMirror().syncFile(record.path));
  // A store's later failure in Node's shape, named by the call (`EIO … fsync`).
  return later?.catch((error: unknown) =>
    withSyscall(syscall, record.path, () => {
      throw error;
    }),
  );
}

function syncNow(fd: number, syscall: 'fsync' | 'fdatasync'): void {
  const later = durability(fd, syscall);
  if (later === undefined) return;
  later.catch(() => {}); // its outcome is the async forms' to report
  throw new NotImplementedError(
    `fs.${syscall}Sync`,
    `this realm's store becomes durable after an asynchronous drain (OPFS in its own realm); fs.${syscall} waits for it`,
  );
}

function syncLater(fd: number, syscall: 'fsync' | 'fdatasync', cb: unknown): void {
  const done = cbOf(cb) as unknown as Callback;
  validatedFd(fd);
  ioTurn(() => durability(fd, syscall)).then(
    () => runNodeCallback(done, null),
    (error: unknown) => runNodeCallback(done, error),
  );
}

export function fsyncSync(fd: number): void {
  syncNow(fd, 'fsync');
}
export function fdatasyncSync(fd: number): void {
  syncNow(fd, 'fdatasync');
}
export function fsync(fd: number, cb: unknown): void {
  syncLater(fd, 'fsync', cb);
}
export function fdatasync(fd: number, cb: unknown): void {
  syncLater(fd, 'fdatasync', cb);
}

/**
 * The `length` bytes at `start` of an async call's view, as Node's binding takes (pointer, length) at the call;
 * read or filled at the I/O, at offset 0. That range gone since (its buffer detached, or shrunk below it) is
 * refused: rifty cannot follow moved memory (Node: a plain buffer's `transfer()` keeps it; a resizable one's
 * races, `EFAULT` or stale bytes; a `resize()` leaves zeros). A zero-length request holds nothing; a non-view
 * passes through to the Sync form's own type check.
 */
export function heldAtCall(
  view: unknown,
  start: number,
  length: number,
  feature: string,
): () => Uint8Array {
  if (length === 0) return () => new Uint8Array(0);
  if (!isView(view)) return () => view as Uint8Array;
  const bytes = bytesOf(view, start, length);
  return () => {
    if (byteLengthOf(bytes) !== length)
      throw new NotImplementedError(
        `${feature}.bufferDetachedInFlight`,
        'a buffer detached or shrunk below the request between the call and its I/O',
      );
    return bytes;
  };
}
export const heldViews = (views: readonly Uint8Array[], feature: string): (() => Uint8Array[]) => {
  const all = views.map((v) => heldAtCall(v, 0, byteLengthOf(v), feature));
  return () => all.map((at) => at());
};

/** Node's `validateBufferArray`; the list as it is now (a binding takes it at the call). */
export function viewsOf(buffers: unknown): Uint8Array[] {
  if (!Array.isArray(buffers) || !buffers.every((b) => ArrayBuffer.isView(b)))
    throw invalidArgType('"buffers" argument', 'an ArrayBufferView[]', buffers);
  return buffers.map((b: ArrayBufferView) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
}

/** Node: a position that is not a number is the fd's offset. */
const positionOf = (position: unknown): number | null =>
  typeof position === 'number' ? position : null;

function joined(views: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(views.reduce((n, v) => n + v.byteLength, 0));
  let at = 0;
  for (const v of views) {
    all.set(v, at);
    at += v.byteLength;
  }
  return all;
}

export function writevSync(fd: number, buffers: unknown, position?: unknown): number {
  const views = viewsOf(buffers);
  return views.length === 0 ? 0 : writeViewsSync(fd, views, position);
}

/** The views' bytes as they are now, one write. */
export function writeViewsSync(
  fd: number,
  views: readonly Uint8Array[],
  position: unknown,
): number {
  const all = joined(views);
  return writeSync(fd, all, 0, all.byteLength, positionOf(position));
}

export function readvSync(fd: number, buffers: unknown, position?: unknown): number {
  return readViewsSync(fd, viewsOf(buffers), position);
}

export function readViewsSync(fd: number, views: readonly Uint8Array[], position: unknown): number {
  validatedFd(fd);
  const all = new Uint8Array(views.reduce((n, v) => n + v.byteLength, 0));
  const count =
    all.byteLength === 0 ? 0 : readSync(fd, all, 0, all.byteLength, positionOf(position));
  let at = 0;
  for (const v of views) {
    if (at >= count) break;
    v.set(all.subarray(at, Math.min(count, at + v.byteLength)));
    at += v.byteLength;
  }
  return count;
}

export function writev(fd: number, buffers: unknown, position: unknown, cb?: unknown): void {
  validatedFd(fd);
  const views = heldViews(viewsOf(buffers), 'fs.writev');
  const done = cbOf(cb || position) as unknown as Callback;
  const at = positionOf(position);
  // The bytes as they are when the write runs, as Node's request reads the buffers.
  ioTurn(() => {
    const now = views();
    return now.length === 0 ? 0 : writeViewsSync(fd, now, at);
  }).then(
    (n) => runNodeCallback(done, null, n, buffers),
    (error: unknown) => runNodeCallback(done, error),
  );
}

export function readv(fd: number, buffers: unknown, position: unknown, cb?: unknown): void {
  validatedFd(fd);
  const views = heldViews(viewsOf(buffers), 'fs.readv');
  const done = cbOf(cb || position) as unknown as Callback;
  const at = positionOf(position);
  ioTurn(() => readViewsSync(fd, views(), at)).then(
    (n) => runNodeCallback(done, null, n, buffers),
    (error: unknown) => runNodeCallback(done, error),
  );
}

for (const [fn, names] of [
  [writev, ['bytesWritten', 'buffer']],
  [readv, ['bytesRead', 'buffers']],
] as const)
  Object.defineProperty(fn, kCustomPromisifyArgs, { value: names, enumerable: false });
