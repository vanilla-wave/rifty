/**
 * Node-compatible `node:fs` (subset).
 *
 * Sync and async APIs share one in-process tree via `syncMirror()`; async wraps
 * sync. OPFS backend (M4+) swaps the mirror for a `FileSystemSyncAccessHandle`
 * one inside the Worker.
 *
 * Encoding: no encoding → Uint8Array (Buffer-tagged); `'utf8'` → string. Matches
 * Node.
 */

import { bytesToString, deferPool, loadBuiltin, unpooledFromString } from '@riftydev/io';
import { VfsError } from '@riftydev/vfs';
import { invalidArgType, outOfRange } from '../internal/node-received.ts';
import { Buffer, type Encoding } from './buffer.ts';
import { at, getOptions, readTwice, validatedInteger, validatedPath } from './fs-arguments.ts';
import { type AnyCallback, cbOf, deliver } from './fs-callback.ts';
import { copyFileSync } from './fs-copy-file.ts';
import { type CpOptions, copyPaths, cpSync } from './fs-cp.ts';
import { Dir } from './fs-dir.ts';
import { fsError, withSyscall } from './fs-errors.ts';
import {
  fdatasync,
  fdatasyncSync,
  fsync,
  fsyncSync,
  heldAtCall,
  readv,
  readvSync,
  writev,
  writevSync,
} from './fs-fd-io.ts';
import {
  constants,
  type OpenFlags,
  closeSync,
  fstatSync,
  ftruncateSync,
  futimesAt,
  futimesSync,
  openPreflight,
  openSync,
  parseOpenFlags,
  readSync,
  resizeFile,
  statStrictOrNull,
  writeSync,
} from './fs-fd-sync.ts';
import { validatedFd } from './fs-fd.ts';
import { fileBackedBlob } from './fs-file-backed-blob.ts';
import {
  FileHandle,
  open as openHandle,
  readFileOf,
  writeFile as writeFileOf,
} from './fs-filehandle.ts';
import { apply, inTurn, ioTurn, rejected } from './fs-io-turn.ts';
import * as members from './fs-members.ts';
import { type PathLike, pathToString, resolvePath } from './fs-path.ts';
import {
  type FdReadOptions,
  type ReadPosition,
  checkReadArguments,
  checkedSliceBounds,
  writePositionOf,
} from './fs-read-arguments.ts';
import { STORE_BYTES, calledBack, ownedBuffer } from './fs-signal.ts';
import { readChecks, unaborted, writeChecks } from './fs-signal.ts';
import { type BigIntStats, Dirent, type StatOptions, Stats, shapeStats } from './fs-stats.ts';
import { readStdin } from './fs-stdio.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { setTimes, utimesArgs } from './fs-times.ts';
import { link, linkSync, statfsSync, symlink, symlinkSync } from './loud-members.ts';
import { runNodeCallback } from './process-lifecycle-events.ts';
import { bytesOf, copyBytes, isAnyArrayBuffer, isView, jsViewBytes } from './view-bytes.ts';
const { Uint8Array } = globalThis; // as at load: a program replacing the global changes no write

type Options = Record<string, unknown>;
type ReadCallback = (
  err: NodeJS.ErrnoException | null,
  bytesRead?: number,
  buffer?: Uint8Array,
) => void;
type WriteCallback = (
  err: NodeJS.ErrnoException | null,
  bytesWritten?: number,
  data?: Uint8Array | string,
) => void;

interface ReadFileOptions {
  encoding?: Encoding | null;
  flag?: string;
}

interface WriteFileOptions extends ReadFileOptions {
  mode?: number;
}

interface MkdirOptions {
  recursive?: boolean;
  mode?: number;
}

interface RmOptions {
  recursive?: boolean;
  force?: boolean;
}

// fsError / withSyscall / FS_ERRNO live in fs-errors.ts (shared with
// fs-streams.ts); pathToString / resolvePath in fs-path.ts.

function toEncodingOrNull(arg: ReadFileOptions | Encoding | null | undefined): Encoding | null {
  if (arg === undefined || arg === null) return null;
  if (typeof arg === 'string') return arg as Encoding;
  return arg.encoding ?? null;
}

function decodeResult(bytes: Uint8Array, encoding: Encoding | null): Uint8Array | string {
  if (encoding === STORE_BYTES) return bytes;
  // No encoding: return an owned, mutable Buffer copy (Node binary-read
  // contract). With encoding: decode zero-copy via io's shared codec (ADR-0082)
  // instead of an intermediate Buffer.from copy.
  if (!encoding) return ownedBuffer(bytes);
  return bytesToString(bytes, encoding);
}

/**
 * Write data as bytes: a string encoded; a view's memory as the engine's, `byteLength` long as Node's
 * lib/fs reads it (the caller copies a view the store keeps). (Shared)ArrayBuffer: Node's refusal.
 * Other object: its elements, copied; primitive: as given (Node refuses both: fs-write-data-argument-types).
 */
function encodeData(data: Uint8Array | string, enc: Encoding | null, native: boolean): Uint8Array {
  // Node: a utf8 string is written natively (no pool); otherwise `Buffer.from` (pool).
  if (typeof data === 'string')
    return native ? unpooledFromString(data, 'utf8') : Buffer.from(data, enc ?? 'utf8');
  if (isView(data)) return bytesOf(data, 0, data.byteLength);
  if (isAnyArrayBuffer(data)) {
    const expected = 'of type string or an instance of Buffer, TypedArray, or DataView';
    throw invalidArgType('"data" argument', expected, data);
  }
  if (data === null || typeof data !== 'object') return data;
  const own = new Uint8Array((data as ArrayLike<number>).length >>> 0);
  own.set(data as ArrayLike<number>);
  return own;
}

function randomMkdtempSuffix(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(6);
  const webCrypto = globalThis.crypto;
  if (webCrypto?.getRandomValues) {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/** Node's `options.encoding === 'utf8' || … === 'utf-8'` (option absent: utf8). */
function isUtf8Name(encoding: Encoding | null): boolean {
  return encoding === null || encoding === 'utf8' || (encoding as string) === 'utf-8';
}

/**
 * Node's `readFileSync` result: `Buffer.allocUnsafe(size)` (a pool slice when small) filled; an
 * empty file is `Buffer.concat([], 0)` after one `Buffer.allocUnsafe(8192)` read; a non-utf8
 * encoding decodes that Buffer (the pool spent as Node's), utf8 reads natively.
 */
function poolRead(bytes: Uint8Array, encoding: Encoding | null): Uint8Array | string {
  if (encoding === STORE_BYTES) return bytes;
  if (encoding !== null && isUtf8Name(encoding)) return bytesToString(bytes, 'utf8');
  let buffer: Buffer;
  if (bytes.length === 0) {
    Buffer.allocUnsafe(8192);
    buffer = Buffer.concat([], 0);
  } else {
    buffer = Buffer.allocUnsafe(bytes.length);
    buffer.set(bytes);
  }
  return encoding ? buffer.toString(encoding) : buffer;
}

function flagOf(opts: ReadFileOptions | Encoding | null | undefined): string | undefined {
  return opts !== null && typeof opts === 'object' ? opts.flag : undefined;
}

export function readFileSync(
  p: string | number,
  opts?: ReadFileOptions | Encoding | null,
): Uint8Array | string {
  const enc = toEncodingOrNull(opts);
  if (typeof p === 'number') {
    const chunks: Uint8Array[] = [];
    let total = 0;
    let chunkSize = 16 * 1024;
    for (;;) {
      const buffer = new Uint8Array(chunkSize);
      const count = readSync(p, buffer, 0, buffer.length, null);
      if (count === 0) break;
      chunks.push(buffer.subarray(0, count));
      total += count;
      if (count === chunkSize && chunkSize < 256 * 1024)
        chunkSize = Math.min(256 * 1024, chunkSize * 2);
    }
    const bytes = new Uint8Array(total);
    for (let i = 0, at = 0; i < chunks.length; at += (chunks[i] as Uint8Array).length, i++)
      bytes.set(chunks[i] as Uint8Array, at);
    return poolRead(bytes, enc);
  }
  const np = resolvePath(p);
  const ps = pathToString(p);
  const flag = flagOf(opts);
  // Honor the `flag` option through the shared open preflight (was: silently
  // ignored): 'a+'/'w+' create a missing file, 'wx'-family raises EEXIST, a
  // writable flag on a directory is EISDIR at OPEN (handoff #2), etc.
  if (flag !== undefined && flag !== 'r') {
    const parsed = parseOpenFlags(flag);
    openPreflight(p, parsed);
    if (!parsed.readable) throw fsError('EBADF', ps, 'read');
  }
  const bytes = withSyscall({ default: 'open', EISDIR: 'read' }, p, () =>
    syncMirror().readFileBytesSync(np),
  );
  return poolRead(bytes, enc);
}

export function writeFileSync(
  p: string | number,
  data: Uint8Array | string,
  opts?: WriteFileOptions | Encoding | null,
): void {
  writeFileImpl(p, data, opts, 'w');
}

export function appendFileSync(
  p: string | number,
  data: Uint8Array | string,
  opts?: WriteFileOptions | Encoding | null,
): void {
  writeFileImpl(p, data, opts, 'a');
}

/**
 * Shared body of `writeFileSync`/`appendFileSync` — in Node they are the SAME
 * operation modulo the default flag ('w' vs 'a'), both honoring an explicit
 * `flag` through open semantics. One impl (review 2026-07-05 handoff #2: the
 * two hand-rolled flag branches drifted — writeFileSync `r+` truncated the
 * tail Node preserves). Flag semantics after {@link openPreflight}:
 * append → concat at EOF; truncate/created → plain write; 'r+' on an existing
 * file → write from offset 0 PRESERVING the tail beyond the data.
 */
function writeFileImpl(
  p: string | number,
  data: Uint8Array | string,
  opts: WriteFileOptions | Encoding | null | undefined,
  defaultFlag: 'w' | 'a',
): void {
  const enc = toEncodingOrNull(opts);
  // Node's native path: `getOptions`' encoding exactly 'utf8'/'utf-8' (no options: its default; `{}`: none).
  const native = opts == null || (enc !== null && isUtf8Name(enc));
  // Node's `isFd`: no open, no flag; the whole data at the fd's offset (`O_APPEND`: its end).
  if (typeof p === 'number') {
    const bytes = encodeData(data, enc, native);
    for (let at = 0; at < bytes.byteLength; ) at += writeSync(p, bytes, at, bytes.byteLength - at);
    return;
  }
  const np = resolvePath(p);
  const ps = pathToString(p);
  const flag = flagOf(opts) ?? defaultFlag;
  const parsed = parseOpenFlags(flag);
  const next = encodeData(data, enc, native);
  // A store may keep what it is given (`MemoryFsSync`), never a guest's memory nor the Buffer
  // pool: one copy of a view or of a `Buffer.from` string; merged writes build their own bytes. A
  // truncating write copies before open's side effects, so a refused copy leaves no file.
  const copy = () => (isView(data) || !native ? copyBytes(next) : next);
  const own = parsed.truncate && !parsed.append ? copy() : undefined;
  // 'w'/'w+' fast path: plain overwrite, one mirror call (errors open-shaped).
  // Keep behavioral gates here in sync with openPreflight: numeric flags can
  // smuggle O_DIRECTORY alongside the w-family bits, and that must be checked
  // before any write happens.
  if (
    parsed.truncate &&
    parsed.create &&
    !parsed.exclusive &&
    !parsed.append &&
    !parsed.directory
  ) {
    withSyscall('open', p, () => syncMirror().writeFileSync(np, own ?? copy()));
    return;
  }
  const { existed } = openPreflight(p, parsed);
  if (!parsed.writable) throw fsError('EBADF', ps, 'write');
  if (!parsed.append && (parsed.truncate || !existed)) {
    withSyscall('open', p, () => syncMirror().writeFileSync(np, own ?? copy()));
    return;
  }
  // A write at the end (`O_APPEND`) or from 0 over the tail ('r+'): one range call (ADR-0576 §2).
  if (next.byteLength > 0)
    withSyscall('open', p, () =>
      syncMirror().writeFileRangeSync(np, next, parsed.append ? null : 0),
    );
}

export function readdirSync(
  p: string,
  opts?: { withFileTypes?: boolean; recursive?: boolean },
): string[] | Dirent[] {
  return withSyscall('scandir', p, () => readdirSyncImpl(p, opts));
}

function readdirSyncImpl(
  p: string,
  opts?: { withFileTypes?: boolean; recursive?: boolean },
): string[] | Dirent[] {
  const root = resolvePath(p);
  if (opts?.recursive) {
    // Breadth-first full-tree walk (Node-identical ordering): each directory's
    // sorted children, level by level. `names` collect the relative path from the
    // arg; `Dirent.parentPath` echoes the arg joined with the containing subdir.
    const names: string[] = [];
    const dirents: Dirent[] = [];
    const queue: Array<{ absDir: string; relPrefix: string; displayDir: string }> = [
      { absDir: root, relPrefix: '', displayDir: p },
    ];
    for (let i = 0; i < queue.length; i++) {
      const { absDir, relPrefix, displayDir } = queue[i] as {
        absDir: string;
        relPrefix: string;
        displayDir: string;
      };
      for (const d of syncMirror().readdirSync(absDir)) {
        const childRel = relPrefix ? `${relPrefix}/${d.name}` : d.name;
        if (opts.withFileTypes) {
          dirents.push(
            new Dirent({
              name: d.name,
              isFile: d.isFile,
              isDirectory: d.isDirectory,
              parentPath: displayDir,
            }),
          );
        } else {
          names.push(childRel);
        }
        if (d.isDirectory) {
          queue.push({
            absDir: `${absDir}/${d.name}`,
            relPrefix: childRel,
            displayDir: `${displayDir}/${d.name}`,
          });
        }
      }
    }
    return opts.withFileTypes ? dirents : names;
  }
  const entries = syncMirror().readdirSync(root);
  if (opts?.withFileTypes) {
    return entries.map(
      (d) =>
        new Dirent({ name: d.name, isFile: d.isFile, isDirectory: d.isDirectory, parentPath: p }),
    );
  }
  return entries.map((d) => d.name);
}

export function mkdirSync(p: string, opts?: MkdirOptions): void {
  withSyscall('mkdir', p, () =>
    syncMirror().mkdirSync(resolvePath(p), { recursive: opts?.recursive ?? false }),
  );
}

/**
 * `fs.statSync(path[, options])`.
 *
 * Honours Node v24 `throwIfNoEntry`: `false` returns `undefined` for a missing
 * path instead of throwing `ENOENT`. Real packages probe with this idiom
 * (opencode's `Filesystem.stat` does `statSync(p, { throwIfNoEntry: false }) ??
 * undefined`; its shell-tool resolution walls on a thrown ENOENT). Overloaded so
 * 1-arg callers keep the `Stats` return; only the `{ throwIfNoEntry: false }`
 * form widens to `Stats | undefined`. Other errors (and a miss without the opt)
 * throw.
 */
function statImpl(
  p: string,
  options: { throwIfNoEntry?: boolean; bigint?: boolean } | undefined,
): Stats | BigIntStats | undefined {
  if (options?.throwIfNoEntry === false) {
    const vs = withSyscall('stat', p, () => syncMirror().statSyncOrNull(resolvePath(p)));
    return vs === null ? undefined : shapeStats(new Stats(vs), options);
  }
  const vs = withSyscall('stat', p, () => syncMirror().statSync(resolvePath(p)));
  return shapeStats(new Stats(vs), options);
}

export function statSync(p: string): Stats;
export function statSync(
  p: string,
  options: { throwIfNoEntry: false; bigint?: boolean },
): Stats | BigIntStats | undefined;
export function statSync(
  p: string,
  options?: { throwIfNoEntry?: boolean; bigint?: boolean },
): Stats | BigIntStats | undefined;
export function statSync(
  p: string,
  options?: { throwIfNoEntry?: boolean; bigint?: boolean },
): Stats | BigIntStats | undefined {
  return statImpl(p, options);
}

export function existsSync(p: string): boolean {
  let np: string;
  try {
    np = resolvePath(p);
  } catch {
    return false; // Node: an invalid path (a NUL, a non-path) does not exist
  }
  return syncMirror().existsSync(np);
}

// Remove-family kind gates (review 2026-07-05 handoff r3): the generic VFS
// rmSync removes any empty-or-file path, so each Node entry point enforces
// its own target-kind contract here — unlink never removes a directory,
// plain rm refuses one, rmdir refuses a file (the gate below).

export function unlinkSync(p: string): void {
  withSyscall('unlink', p, () => {
    const np = resolvePath(p);
    // Errno persona: Linux EISDIR (FS_ERRNO's Linux ABI + the WASI layer's
    // E_ISDIR choice); darwin Node reports EPERM — host-divergent, so the
    // guard is conformance-pinned, not parity-pinned.
    if (syncMirror().statSyncOrNull(np)?.isDirectory) throw new VfsError('EISDIR', np);
    syncMirror().rmSync(np, {});
  });
}

/** Node's `validateRmOptions` type checks (at the call for `fs.rm`). */
function rmOptionsOf(opts: unknown): void {
  if (opts === undefined) return;
  if (typeof opts !== 'object' || opts === null || Array.isArray(opts))
    throw invalidArgType('"options" argument', 'of type object', opts);
  for (const key of ['recursive', 'force'] as const) {
    const value = (opts as RmOptions)[key];
    if (value !== undefined && typeof value !== 'boolean')
      throw invalidArgType(`"options.${key}" property`, 'of type boolean', value);
  }
}

export function rmSync(p: string, opts?: RmOptions): void {
  rmOptionsOf(opts);
  const np = resolvePath(p);
  // Node's rm refuses ANY directory without `recursive` — ERR_FS_EISDIR, a
  // JS-layer SystemError (POSITIVE errno, message embeds the path AS PASSED).
  // `force` does not suppress it, and a non-empty dir is the SAME error, not
  // ENOTEMPTY (probed v24). Parity: fs/error-shape-errno-syscall.
  if (!opts?.recursive && syncMirror().statSyncOrNull(np)?.isDirectory) {
    const ps = pathToString(p);
    throw Object.assign(
      new Error(`Path is a directory: rm returned EISDIR (is a directory) ${ps}`),
      { name: 'SystemError', code: 'ERR_FS_EISDIR', errno: 21, syscall: 'rm', path: ps },
    );
  }
  // Node's rm stats the target before removing — a missing path (without
  // `force`) reports syscall 'lstat', not 'unlink'.
  try {
    withSyscall('lstat', p, () =>
      syncMirror().rmSync(np, { recursive: opts?.recursive, force: opts?.force }),
    );
  } catch (err) {
    if (opts?.recursive && opts?.force && (err as { code?: string } | null)?.code === 'ENOTDIR') {
      return;
    }
    throw err;
  }
}

export function rmdirSync(p: string, opts?: { recursive?: boolean }): void {
  withSyscall('rmdir', p, () => {
    const np = resolvePath(p);
    // Node parity: rmdir on a non-directory is ENOTDIR — the shared rmSync
    // backend happily unlinks files, which would silently DELETE them here.
    const st = syncMirror().statSyncOrNull(np);
    if (st && !st.isDirectory) throw new VfsError('ENOTDIR', np);
    syncMirror().rmSync(np, { recursive: opts?.recursive });
  });
}

export function renameSync(src: string, dst: string): void {
  // ADR-0090: native VFS rename — atomic-where-possible and mtime-preserving
  // (the prior read+write+rm restamped mtime and copied subtrees).
  withSyscall(
    'rename',
    src,
    () => syncMirror().renameSync(resolvePath(src), resolvePath(dst)),
    pathToString(dst),
  );
}

// VFS has no symlinks until M12, so `lstat` === `stat` and `realpath` is just
// the normalised absolute path. These are CORRECT for our fs model, not stubs:
// real packages hit them on the happy path (chokidar/Vite's watcher calls
// `fs.realpath`/`fs.lstat`; an earlier loud-throw aborted `vite createServer`).
// Ratified by ADR-0050 (reverses the prior `NotImplementedError`).
// TODO(M12): when a symlink layer lands, revisit `lstatSync`/`realpathSync`/
// `readlinkSync`/`Stats.isSymbolicLink()` together to resolve/inspect links.
function lstatImpl(p: string, options: StatOptions | undefined): Stats | BigIntStats {
  const vs = withSyscall('lstat', p, () => syncMirror().statSync(resolvePath(p)));
  return shapeStats(new Stats(vs), options);
}

export function lstatSync(p: string, options?: StatOptions): Stats | BigIntStats {
  return lstatImpl(p, options);
}

export function readlinkSync(p: string): string {
  // No symlinks: a path either doesn't exist (ENOENT) or is not a link (EINVAL).
  const np = resolvePath(p);
  const ps = pathToString(p);
  withSyscall('readlink', p, () => syncMirror().statSync(np));
  throw fsError('EINVAL', ps, 'readlink');
}

function _realpathSyncImpl(p: string): string {
  const np = resolvePath(p);
  // Node absolutizes before the failing lstat, so the error path is the
  // RESOLVED one (unlike the as-passed rule everywhere else).
  withSyscall('lstat', np, () => syncMirror().statSync(np));
  return np;
}

// Node's `fs.realpathSync.native` is a separate (C++) impl; with no symlinks
// it's identical to ours.
export const realpathSync: ((p: string) => string) & { native: (p: string) => string } =
  Object.assign(_realpathSyncImpl, { native: _realpathSyncImpl });

export { copyFileSync, cpSync };
/** For the isolate guest's stream core (`fs.promises.pipeline` over a handle): Node's class, its refs. */
export { FileHandle, kRef, kUnref } from './fs-filehandle.ts';
export {
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  futimesSync,
  openSync,
  readSync,
  statStrictOrNull,
  writeSync,
};

export function truncateSync(p: PathLike, len = 0): void {
  withSyscall('open', p, () => resizeFile(resolvePath(p), len));
}

export function mkdtempSync(
  prefix: PathLike,
  _opts?: Encoding | { encoding?: Encoding | null },
): string {
  const prefixText = pathToString(prefix);
  for (let attempt = 0; attempt < 128; attempt++) {
    const candidate = `${prefixText}${randomMkdtempSuffix()}`;
    try {
      mkdirSync(resolvePath(candidate));
      return candidate;
    } catch (err) {
      if ((err as { code?: string }).code !== 'EEXIST') throw err;
    }
  }
  throw fsError('EEXIST', prefixText, 'mkdtemp');
}

// 'opendir' is PATHLESS in Node's rendering — withSyscall omits the name.
const dirEntries = (p: PathLike): Dirent[] =>
  withSyscall(
    'opendir',
    p,
    () => readdirSyncImpl(p as string, { withFileTypes: true }) as Dirent[],
  );

/** Node's `Dir` constructor: `{ bufferSize: 32, ...options }`, a positive uint32. */
function dirBufferSize(options: unknown): number {
  const { bufferSize } = { bufferSize: 32, ...getOptions(options, { encoding: 'utf8' }) };
  if (typeof bufferSize !== 'number')
    throw invalidArgType('"options.bufferSize" property', 'of type number', bufferSize);
  if (!Number.isInteger(bufferSize))
    throw outOfRange('options.bufferSize', 'an integer', bufferSize);
  if (bufferSize < 1 || bufferSize > 4_294_967_295)
    throw outOfRange('options.bufferSize', '>= 1 && <= 4294967295', bufferSize);
  return bufferSize;
}

export function opendirSync(p: PathLike, opts?: { encoding?: Encoding; bufferSize?: number }): Dir {
  const o = getOptions(opts, { encoding: 'utf8' });
  const entries = dirEntries(p);
  return new Dir(pathToString(p), entries, dirBufferSize(o));
}

export function utimesSync(p: string, atime: number | Date, mtime: number | Date): void {
  const times = utimesArgs(atime, mtime);
  withSyscall('utime', p, () => setTimes(resolvePath(p), times));
}

// `fs.lutimesSync` — under the no-symlink VFS model (ADR-0050) a path is never a
// link, so setting "the link's" times is exactly setting the file's (same
// precedent as `lstatSync === statSync`).
export function lutimesSync(p: string, atime: number | Date, mtime: number | Date): void {
  const times = utimesArgs(atime, mtime);
  withSyscall('lutime', p, () => setTimes(resolvePath(p), times));
}

export function futimes(fd: number, atime: unknown, mtime: unknown, cb: unknown) {
  const times = utimesArgs(atime as number, mtime as number);
  const done = cbOf(cb);
  validatedFd(fd);
  deliver(
    done,
    ioTurn(() => futimesAt(fd, times)),
    true,
  );
}

/**
 * `fs.openAsBlob(path[, options])` (v19.8) — read the VFS bytes into a resolved
 * `Blob` (default `type` is `''`). Eager read: not Node's lazy file-backed Blob (a later change of the
 * file leaves it readable; Node: `NotReadableError`) — backlog runtime-js/fs-open-as-blob-eager-read.
 */
export async function openAsBlob(p: PathLike, options?: { type?: string }): Promise<Blob> {
  let bytes: Uint8Array;
  try {
    bytes = syncMirror().readFileBytesSync(resolvePath(p));
  } catch {
    // Node wraps an unopenable path (missing file / directory) as a generic
    // ERR_INVALID_ARG_VALUE, NOT the raw ENOENT — match that observable rejection.
    throw Object.assign(new Error('Unable to open file as blob'), {
      code: 'ERR_INVALID_ARG_VALUE',
    });
  }
  return fileBackedBlob(bytes, options?.type ?? '');
}

/** A promise form: Node's synchronous part (a throw rejects) at the call, its operation in its turn. */
function promised<A extends unknown[], R>(parse: (...args: A) => (() => R) | Promise<R>) {
  return (...args: A): Promise<R> => {
    let run: (() => R) | Promise<R>;
    try {
      run = apply(parse, undefined, args);
    } catch (error) {
      return rejected(error);
    }
    return typeof run === 'function' ? ioTurn(run) : run;
  };
}

/** Each async API's operation over its call-time record (`fs-arguments.ts`). */
const op = {
  readFile: (r: ReturnType<typeof at.readFile>) => {
    const checks = readChecks(r, decodeResult, parseOpenFlags);
    return ioTurn(
      () => readFileSync(r.path as string, { flag: r.flag, encoding: checks.encoding() }),
      checks,
    );
  },
  writeFile: (r: ReturnType<typeof at.writeFile>) => {
    const checks = writeChecks(r, () => closeSync(openSync(r.path as string, r.flag, r.mode)));
    return ioTurn(() => {
      const bytes = r.promise && isView(r.bytes) ? jsViewBytes(r.bytes) : r.bytes;
      const data = checks.again(bytes);
      // A caller's fd: Node's `writeAll` writes once even zero bytes (a read-only fd: `EBADF`).
      if (typeof r.path === 'number' && data.byteLength === 0) writeSync(r.path, data);
      else writeFileSync(r.path as string, data, { flag: r.flag, mode: r.mode });
    }, checks);
  },
  readdir: (r: ReturnType<typeof at.readdir>) => () => readdirSync(r.path, r),
  mkdir: (r: ReturnType<typeof at.mkdir>) => () => {
    mkdirSync(r.path, r);
  },
  rm: (r: ReturnType<typeof at.rm>) => () => rmSync(r.path, r),
  rmdir: (r: ReturnType<typeof at.rmdir>) => () => rmdirSync(r.path, r),
  stat: (r: ReturnType<typeof at.stat>) => () => {
    const stats = r.lstat ? lstatImpl(r.path, r) : statImpl(r.path, r);
    r.late();
    return stats;
  },
  realpath: (r: ReturnType<typeof at.realpath>) => () => r.encode(realpathSync(r.path)),
  cp: (r: ReturnType<typeof at.cp>) => () => copyPaths(r.src, r.dest, r.options as CpOptions, true),
  utimes: (r: ReturnType<typeof at.utimes>) => () =>
    withSyscall('utime', r.path, () => setTimes(resolvePath(r.path), r.times)),
};

export const promises = {
  // A `FileHandle` in the path's place: from its offset, as Node's `readFileHandle`/`writeFileHandle`.
  readFile: promised((path: unknown, options?: unknown) =>
    path instanceof FileHandle
      ? readFileOf(path, options)
      : op.readFile(unaborted(at.readFile(path, options, true))),
  ),
  writeFile: promised((path: unknown, data: unknown, options?: unknown) =>
    path instanceof FileHandle
      ? writeFileOf(path, data, options)
      : op.writeFile(unaborted(at.writeFile(path, data, options, true))),
  ),
  appendFile: promised((path: unknown, data: unknown, options?: unknown) =>
    path instanceof FileHandle
      ? writeFileOf(path, data, options)
      : op.writeFile(unaborted(at.appendFile(path, data, options, true))),
  ),
  open: openHandle,
  ...members.promisesMembers,
  mkdtempDisposable,
  readdir: promised((path: unknown, options?: unknown) =>
    op.readdir(at.readdir(path, options, true)),
  ),
  mkdir: promised((path: unknown, options?: unknown) => op.mkdir(at.mkdir(path, options, true))),
  rm: promised((path: unknown, options?: unknown) => op.rm(at.rm(path, options))),
  rmdir: promised((path: unknown, options?: unknown) => op.rmdir(at.rmdir(path, options, true))),
  unlink: promised((path: unknown) =>
    (
      (p) => () =>
        unlinkSync(p)
    )(validatedPath(path)),
  ),
  stat: promised((path: unknown, options?: unknown) =>
    op.stat(at.stat(path, options, true, false)),
  ),
  lstat: promised((path: unknown, options?: unknown) =>
    op.stat(at.stat(path, options, true, true)),
  ),
  async symlink(...args: unknown[]): Promise<never> {
    return symlink(...args);
  },
  async link(...args: unknown[]): Promise<never> {
    return link(...args);
  },
  readlink: promised((path: unknown, options?: unknown) =>
    (
      (r) => () =>
        readlinkSync(r)
    )(at.encodingOnly(path, options, 'oldPath')),
  ),
  realpath: promised((path: unknown, options?: unknown) =>
    op.realpath(at.realpath(path, options, true)),
  ),
  access: promised(members.accessProbe),
  copyFile: promised((src: unknown, dest: unknown, mode?: unknown) =>
    (
      (s, d) => () =>
        copyFileSync(s, d, (mode ?? 0) as number)
    )(validatedPath(src, 'src'), validatedPath(dest, 'dest')),
  ),
  rename: promised((from: unknown, to: unknown) =>
    (
      (s, d) => () =>
        renameSync(s, d)
    )(validatedPath(from, 'oldPath'), validatedPath(to, 'newPath')),
  ),
  cp: promised((src: unknown, dest: unknown, options?: unknown) =>
    op.cp(at.cp(src, dest, options)),
  ),
  truncate: promised((path: unknown, len?: unknown) =>
    (
      (p) => () =>
        truncateSync(p, (len ?? 0) as number)
    )(validatedPath(path)),
  ),
  mkdtemp: promised((prefix: unknown, options?: unknown) =>
    (
      (r) => () =>
        mkdtempSync(r)
    )(at.encodingOnly(prefix, options, 'prefix')),
  ),
  opendir: promised((path: unknown, options?: unknown) => {
    const p = validatedPath(path);
    const o = getOptions(options, { encoding: 'utf8' });
    // Node builds the Dir once the open settles: its options are read then.
    return () => new Dir(p, dirEntries(p), dirBufferSize(o));
  }),
  utimes: promised((path: unknown, atime: unknown, mtime: unknown) =>
    op.utimes(at.utimes(path, atime, mtime)),
  ),
  lutimes: promised((path: unknown, atime: unknown, mtime: unknown) => {
    const r = at.utimes(path, atime, mtime);
    return () => withSyscall('lutime', r.path, () => setTimes(resolvePath(r.path), r.times));
  }),
  constants,
};

export function readFile(p: unknown, options: unknown, cb?: unknown): void {
  const done = cbOf(cb || options);
  const r = at.readFile(p, options, false);
  if (!calledBack(r, done)) deliver(done, op.readFile(r));
}

export function open(p: PathLike, ...rest: unknown[]): void {
  // Node's open: the callback is the last argument.
  const done = cbOf(rest[rest.length - 1]);
  const [flags, mode] = rest.slice(0, -1);
  deliver(done, inTurn(openSync)(p, (flags ?? 'r') as OpenFlags, mode as number | undefined));
}

export function close(fd: number, cb?: unknown): void {
  // Node's `close(fd)` takes a default callback.
  const done = cb === undefined ? () => {} : cbOf(cb);
  validatedFd(fd);
  deliver(done, inTurn(closeSync)(fd), true);
}

/** Node's `fs.read` argument forms; the position and lengths are fixed at the call. */
export function read(
  fd: number,
  buffer: Uint8Array,
  offset: number | FdReadOptions | ReadCallback,
  length?: number | ReadCallback,
  position?: ReadPosition | ReadCallback,
  cb?: ReadCallback,
): void;
export function read(fd: number, ...args: unknown[]): void;
export function read(fd: number, ...args: unknown[]): void {
  validatedFd(fd);
  let [buffer, offset, length, position, callback] = args;
  if (args.length <= 3) {
    let params = null as (FdReadOptions & { buffer?: Uint8Array }) | null;
    if (args.length === 3) {
      callback = length;
      params = offset as FdReadOptions;
    } else if (args.length === 2) {
      if (!(buffer instanceof Uint8Array)) {
        params = buffer as typeof params;
        buffer = params?.buffer ?? Buffer.alloc(16384);
      }
      callback = offset;
    } else {
      callback = buffer;
      buffer = Buffer.alloc(16384);
    }
    const view = buffer as Uint8Array;
    ({ offset = 0, length = view.byteLength - (offset as number), position = null } = params ?? {});
  }
  const view = buffer as Uint8Array;
  const done = cbOf(callback) as ReadCallback;
  const options = {
    offset: typeof offset === 'number' ? offset : 0,
    length: typeof length === 'number' ? length : view.byteLength,
    position: (position ?? null) as ReadPosition,
  };
  // Node validates the arguments synchronously, before any callback (stdin too); its binding takes the memory.
  checkReadArguments(view, options.offset, options.length, options.position);
  if (fd === 0) {
    try {
      readStdin(view, options, done);
    } catch (error) {
      deferPool(() => runNodeCallback(done, error as NodeJS.ErrnoException));
    }
    return;
  }
  const bytes = heldAtCall(view, options.offset, options.length, 'fs.read');
  ioTurn(() => readSync(fd, bytes(), 0, options.length, options.position)).then(
    (bytesRead) => runNodeCallback(done, null, bytesRead, view),
    (e) => runNodeCallback(done, e as NodeJS.ErrnoException),
  );
}

/** Node's `fs.write` argument forms; offset, length, position and encoding are the call's. */
export function write(
  fd: number,
  data: Uint8Array | string,
  offset?: number | null | WriteCallback,
  length?: number | Encoding | WriteCallback,
  position?: number | null | WriteCallback,
  cb?: WriteCallback,
): void;
export function write(fd: number, data: Uint8Array | string, ...args: unknown[]): void;
export function write(fd: number, data: Uint8Array | string, ...args: unknown[]): void {
  validatedFd(fd);
  let [offset, length, position, callback] = args;
  let run: () => number;
  if (typeof data !== 'string') {
    callback = callback || position || length || offset;
    if (typeof offset === 'object')
      ({
        offset = 0,
        length = data.byteLength - (offset as unknown as number),
        position = null,
      } = (offset ?? {}) as FdReadOptions);
    const at = typeof offset === 'number' ? offset : 0;
    const len = typeof length === 'number' ? length : data.byteLength - at;
    const pos = writePositionOf(position);
    checkedSliceBounds(data, at, len);
    const bytes = heldAtCall(data, at, len, 'fs.write');
    run = () => writeSync(fd, bytes(), 0, len, pos);
  } else {
    if (typeof position !== 'function') {
      if (typeof offset === 'function') [position, offset] = [offset, null];
      else position = length;
      length = 'utf8';
    }
    callback = position;
    const pos = writePositionOf(offset);
    const encoding = (typeof length === 'string' ? length : 'utf8') as Encoding;
    run = () => writeSync(fd, data, pos, encoding);
  }
  const done = cbOf(callback) as WriteCallback;
  ioTurn(run).then(
    (bytesWritten) => runNodeCallback(done, null, bytesWritten, data),
    (e) => runNodeCallback(done, e as NodeJS.ErrnoException),
  );
}

export function fstat(fd: number, options: unknown, cb?: unknown): void {
  const [o, done] =
    typeof options === 'function' ? [{}, options] : [(options ?? {}) as Options, cb];
  const bigint = readTwice(o as Options, 'bigint');
  cbOf(done);
  validatedFd(fd);
  deliver(
    done as AnyCallback,
    ioTurn(() => fstatSync(fd, { bigint: bigint === true })),
  );
}

export function ftruncate(fd: number, lenOrCb: unknown = 0, cb?: unknown): void {
  const len = typeof lenOrCb === 'function' ? 0 : lenOrCb;
  const callback = typeof lenOrCb === 'function' ? lenOrCb : cb;
  const size = Math.max(0, validatedInteger(len, 'len'));
  const done = cbOf(callback);
  validatedFd(fd);
  deliver(done, inTurn(ftruncateSync)(fd, size), true);
}

export function writeFile(p: unknown, data: unknown, options: unknown, cb?: unknown) {
  const done = cbOf(cb || options);
  const r = at.writeFile(p, data, options, false);
  if (!calledBack(r, done)) deliver(done, op.writeFile(r), true);
}

export function appendFile(p: unknown, data: unknown, options: unknown, cb?: unknown) {
  const done = cbOf(cb || options);
  const r = at.appendFile(p, data, options, false);
  if (!calledBack(r, done)) deliver(done, op.writeFile(r), true);
}

export function rm(p: unknown, options: unknown, cb?: unknown): void {
  // Node's rm checks its path and options at the call, not its callback.
  const [o, done] = typeof options === 'function' ? [undefined, options] : [options, cb];
  deliver(done as AnyCallback, ioTurn(op.rm(at.rm(p, o))), true);
}

export function readdir(p: unknown, options: unknown, cb?: unknown): void {
  const done = cbOf(typeof options === 'function' ? options : cb);
  deliver(done, ioTurn(op.readdir(at.readdir(p, options, false))));
}

export function mkdir(p: unknown, options: unknown, cb?: unknown): void {
  const operation = op.mkdir(
    at.mkdir(p, typeof options === 'function' ? undefined : options, false),
  );
  deliver(cbOf(typeof options === 'function' ? options : cb), ioTurn(operation), true);
}

export function stat(p: unknown, options: unknown, cb?: unknown): void {
  const [o, done] = typeof options === 'function' ? [{}, options] : [options, cb];
  cbOf(done);
  deliver(done as AnyCallback, ioTurn(op.stat(at.stat(p, o, false, false))));
}

export function lstat(p: unknown, options: unknown, cb?: unknown): void {
  const [o, done] = typeof options === 'function' ? [{}, options] : [options, cb];
  cbOf(done);
  deliver(done as AnyCallback, ioTurn(op.stat(at.stat(p, o, false, true))));
}

export function unlink(p: unknown, cb: unknown): void {
  const done = cbOf(cb);
  const path = validatedPath(p);
  deliver(
    done,
    ioTurn(() => unlinkSync(path)),
    true,
  );
}

const _realpath = (p: unknown, options: unknown, cb?: unknown): void => {
  const done = cbOf(typeof options === 'function' ? options : cb);
  deliver(done, ioTurn(op.realpath(at.realpath(p, options, false))));
};
// `fs.realpath.native` mirrors `realpathSync.native` — chokidar/promisify reach
// for the callback form; some code reads `.native`.
// Its binding takes `encoding` at the call (Node's `realpath.native`).
const realpathNative = (p: unknown, options: unknown, cb?: unknown): void => {
  const done = cbOf(typeof options === 'function' ? options : cb);
  deliver(done, ioTurn(op.realpath(at.realpath(p, options, true))));
};
export const realpath: typeof _realpath & { native: typeof _realpath } = Object.assign(_realpath, {
  native: realpathNative,
});

export function readlink(p: unknown, options: unknown, cb?: unknown): void {
  const done = cbOf(typeof options === 'function' ? options : cb);
  deliver(
    done,
    ioTurn(
      (
        (r) => () =>
          readlinkSync(r)
      )(at.encodingOnly(p, options)),
    ),
  );
}

export function access(p: unknown, mode: unknown, cb?: unknown): void {
  // No array destructuring: a program's `Array.prototype[Symbol.iterator]` reaches no call (`fs/no-signal-altered-globals`).
  const m = typeof mode === 'function' ? undefined : mode;
  const done = typeof mode === 'function' ? mode : cb;
  validatedPath(p);
  const callback = cbOf(done);
  deliver(callback, ioTurn(members.accessProbe(p, m)), true);
}

export function copyFile(src: unknown, dst: unknown, mode: unknown, cb?: unknown): void {
  const [m, done] = typeof mode === 'function' ? [0, mode] : [mode, cb];
  const s = validatedPath(src, 'src');
  const d = validatedPath(dst, 'dest');
  deliver(
    cbOf(done),
    ioTurn(() => copyFileSync(s, d, (m ?? 0) as number)),
    true,
  );
}

export function rename(src: unknown, dst: unknown, cb: unknown): void {
  const done = cbOf(cb);
  deliver(done, promises.rename(src, dst), true);
}

export function truncate(p: unknown, lenOrCb?: unknown, cb?: unknown): void {
  const [len, done] = typeof lenOrCb === 'function' ? [0, lenOrCb] : [lenOrCb ?? 0, cb];
  cbOf(done);
  const path = validatedPath(p);
  deliver(
    done as AnyCallback,
    ioTurn(() => truncateSync(path, len as number)),
    true,
  );
}

export function mkdtemp(prefix: unknown, options?: unknown, cb?: unknown): void {
  const done = cbOf(typeof options === 'function' ? options : cb);
  deliver(
    done,
    ioTurn(
      (
        (r) => () =>
          mkdtempSync(r)
      )(at.encodingOnly(prefix, options, 'prefix')),
    ),
  );
}

export function opendir(p: unknown, options?: unknown, cb?: unknown): void {
  const done = cbOf(typeof options === 'function' ? options : cb, 'callback');
  const path = validatedPath(p);
  const o = getOptions(options, { encoding: 'utf8' });
  // Node builds the Dir in the open's completion: an invalid `bufferSize` throws there, uncaught.
  const callback = done as unknown as (err: unknown, dir?: Dir) => void;
  ioTurn(() => dirEntries(path)).then(
    (entries) => {
      let dir: Dir;
      try {
        dir = new Dir(path, entries, dirBufferSize(o));
      } catch (error) {
        queueMicrotask(() => {
          throw error;
        });
        return;
      }
      runNodeCallback(callback, null, dir);
    },
    (e) => runNodeCallback(callback, e),
  );
}

export { Stats, Dirent, Dir };
export { createReadStream, createWriteStream } from './fs-streams.ts';
export { watch, watchFile, unwatchFile, FSWatcher } from './fs-watch.ts';
import {
  FileReadStream,
  FileWriteStream,
  createReadStream,
  createWriteStream,
} from './fs-streams.ts';
import { unwatchFile, watch, watchFile } from './fs-watch.ts';

// `exists`, `rmdir`, `mkdtempDisposable*`: members over this module's path ops (`fs-members.ts` holds the rest).
// The dispose symbols as plain `symbol`s: the published d.ts stays ES2022 (`published-dts.test.ts`).
const dispose: symbol = Symbol.dispose;
const asyncDispose: symbol = Symbol.asyncDispose;
/** `fs.exists(path, cb)`: `cb(boolean)`; a path Node's `access` refuses is `false` at the call. */
function exists(path: unknown, cb: unknown): void {
  const done = cbOf(cb) as unknown as (found: boolean) => void;
  let p: string;
  try {
    p = validatedPath(path);
  } catch {
    done(false);
    return;
  }
  ioTurn(() => existsSync(p)).then(done, () => done(false));
}
Object.defineProperty(exists, Symbol.for('nodejs.util.promisify.custom'), {
  value: function exists(path: unknown): Promise<boolean> {
    const fs = loadBuiltin('fs') as unknown as { exists: (p: unknown, cb: unknown) => void };
    return new Promise((resolve) => fs.exists(path, resolve));
  },
});

function rmdir(path: unknown, options: unknown, cb?: unknown): void {
  const [o, done] = typeof options === 'function' ? [undefined, options] : [options, cb];
  const callback = cbOf(done);
  const r = at.rmdir(path, o, false);
  deliver(
    callback,
    ioTurn(() => rmdirSync(r.path, r)),
    true,
  );
}

/** `fs.mkdtempDisposableSync`: the directory, and its removal as `Symbol.dispose`. */
function mkdtempDisposableSync(prefix: unknown, options?: unknown) {
  const path = mkdtempSync(prefix as string, getOptions(options) as never);
  const full = resolvePath(path);
  const remove = () => rmSync(full, { recursive: true, force: true });
  return { __proto__: null, path, remove, [dispose]: remove };
}
async function mkdtempDisposable(prefix: unknown, options?: unknown) {
  const path = (await promises.mkdtemp(prefix, options)) as string;
  const full = resolvePath(path);
  const remove = async () => {
    await promises.rm(full, { recursive: true, force: true });
  };
  return {
    __proto__: null,
    path,
    remove,
    async [asyncDispose]() {
      await remove();
    },
  };
}

// Node's arities (`Function.length`): rest and optional parameters here count otherwise.
for (const [target, lengths] of [
  [
    { stat, lstat, fstat, ftruncate, open, close, read, write, symlink },
    [1, 1, 1, 1, 4, 1, 6, 6, 4],
  ],
  [
    promises,
    {
      readFile: 2,
      writeFile: 3,
      appendFile: 3,
      readdir: 2,
      mkdir: 2,
      rm: 2,
      rmdir: 2,
      unlink: 1,
      stat: 1,
      lstat: 1,
      readlink: 2,
      realpath: 2,
      access: 1,
      copyFile: 3,
      rename: 2,
      cp: 3,
      truncate: 1,
      mkdtemp: 2,
      opendir: 3,
      utimes: 3,
      lutimes: 3,
      symlink: 3,
    },
  ],
] as const) {
  const entries = Array.isArray(lengths)
    ? Object.keys(target).map(
        (name, index) => [name, (lengths as readonly number[])[index]] as const,
      )
    : Object.entries(lengths);
  for (const [name, length] of entries)
    Object.defineProperty((target as Record<string, unknown>)[name], 'length', { value: length });
}

const fs = {
  appendFile,
  appendFileSync,
  access,
  accessSync: members.accessSync,
  chown: members.chown,
  chownSync: members.chownSync,
  chmod: members.chmod,
  chmodSync: members.chmodSync,
  close,
  closeSync,
  copyFile,
  copyFileSync,
  cp: members.cp,
  cpSync,
  createReadStream,
  createWriteStream,
  exists,
  existsSync,
  fchown: members.fchown,
  fchownSync: members.fchownSync,
  fchmod: members.fchmod,
  fchmodSync: members.fchmodSync,
  fdatasync,
  fdatasyncSync,
  fstat,
  fstatSync,
  fsync,
  fsyncSync,
  ftruncate,
  ftruncateSync,
  futimes,
  futimesSync,
  glob: members.glob,
  globSync: members.globSync,
  lchown: members.lchown,
  lchownSync: members.lchownSync,
  // Linux: Node's own `undefined` (no `O_SYMLINK`); the platform identity decides it.
  lchmod: undefined,
  lchmodSync: undefined,
  link,
  linkSync,
  lstat,
  lstatSync,
  lutimes: members.lutimes,
  lutimesSync,
  mkdir,
  mkdirSync,
  mkdtemp,
  mkdtempSync,
  mkdtempDisposableSync,
  open,
  openSync,
  openAsBlob,
  readdir,
  readdirSync,
  read,
  readSync,
  readv,
  readvSync,
  readFile,
  readFileSync,
  readlink,
  readlinkSync,
  realpath,
  realpathSync,
  rename,
  renameSync,
  rm,
  rmSync,
  rmdir,
  rmdirSync,
  stat,
  statfs: members.statfs,
  statSync,
  statfsSync,
  symlink,
  symlinkSync,
  truncate,
  truncateSync,
  unwatchFile,
  unlink,
  unlinkSync,
  utimes: members.utimes,
  utimesSync,
  watch,
  watchFile,
  writeFile,
  writeFileSync,
  write,
  writeSync,
  writev,
  writevSync,
  Dirent,
  Stats,
  // Node-named stream classes: `destroy`/`send` probe `stream instanceof
  // fs.ReadStream` on cleanup — an absent class makes that probe throw.
  ReadStream: FileReadStream,
  WriteStream: FileWriteStream,
  FileReadStream,
  FileWriteStream,
  Utf8Stream: members.Utf8Stream,
  _toUnixTimestamp: members._toUnixTimestamp,
  Dir,
  opendir,
  opendirSync,
  constants,
  promises,
};
members.shapeAsNode(fs, constants);
export default fs;

// eslint-disable-next-line @typescript-eslint/no-namespace
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace NodeJS {
    interface ErrnoException extends Error {
      code?: string;
      errno?: number;
      path?: string;
      syscall?: string;
    }
  }
}
