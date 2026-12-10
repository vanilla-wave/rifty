/**
 * The fd table's Sync core (Node v24.16.0, Linux): `open`/`close`/`read`/`write`/`fstat`/`ftruncate`/`futimes`
 * Sync, the open flags and their preflight, `constants`. Below `fs.ts` and the fd members built on it
 * (`fs-fd-io.ts`, `fs-filehandle.ts`), so neither imports `fs.ts`.
 */

import { NotImplementedError, unpooledFromString } from '@riftydev/io';
import { VfsError } from '@riftydev/vfs';
import type { Encoding } from './buffer.ts';
import { validatedInteger } from './fs-arguments.ts';
import { fsError, withSyscall } from './fs-errors.ts';
import { type FdRecord, fdTable, getFd, onFdFile, validatedFd } from './fs-fd.ts';
import {
  type PathLike,
  pathToString,
  refusingLinkBodyCreate,
  resolvePath,
  slashed,
  slashedCreate,
} from './fs-path.ts';
import {
  type FdReadOptions,
  type ReadPosition,
  assertNonNegativeInteger,
  checkedSliceBounds,
  readPositionOf,
  writePositionOf,
} from './fs-read-arguments.ts';
import { type BigIntStats, type StatOptions, Stats, shapeStats } from './fs-stats.ts';
import { closeStdin, readStdinSync, statStdin, writeStdio } from './fs-stdio.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { setTimes, utimesArgs } from './fs-times.ts';
import { masked, parseFileMode } from './process-umask.ts';
import { bytesOf, isView } from './view-bytes.ts';
const { Uint8Array } = globalThis; // as at load: a program replacing the global changes no write

export type OpenFlags = string | number;

export interface ParsedOpenFlags {
  readable: boolean;
  writable: boolean;
  create: boolean;
  exclusive: boolean;
  truncate: boolean;
  append: boolean;
  directory: boolean;
  noFollow: boolean;
}

// ADR-0153: faithful Node Linux-ABI fs constants (real numeric values; gap lives at the
// syscall boundary in `parseOpenFlags`/`copyFileSync`, not on a constant read). Linux-ABI
// to match the Linux-pinned `os.constants` — excludes macOS-only `O_SYMLINK`. O_* values
// mirror asm-generic/fcntl.h; mode bits / UV_* are POSIX/libuv (cross-platform). Verified
// against the Node oracle by the constants parity case (CI-Linux for the divergent O_*).
export const constants = {
  F_OK: 0,
  R_OK: 4,
  W_OK: 2,
  X_OK: 1,
  O_RDONLY: 0,
  O_WRONLY: 1,
  O_RDWR: 2,
  O_CREAT: 64,
  O_EXCL: 128,
  O_NOCTTY: 256,
  O_TRUNC: 512,
  O_APPEND: 1024,
  O_NONBLOCK: 2048,
  O_DSYNC: 4096,
  O_DIRECT: 16384,
  O_DIRECTORY: 65536,
  O_NOFOLLOW: 131072,
  O_NOATIME: 262144,
  O_SYNC: 1052672,
  S_IFMT: 61440,
  S_IFREG: 32768,
  S_IFDIR: 16384,
  S_IFCHR: 8192,
  S_IFBLK: 24576,
  S_IFIFO: 4096,
  S_IFLNK: 40960,
  S_IFSOCK: 49152,
  S_IRWXU: 448,
  S_IRUSR: 256,
  S_IWUSR: 128,
  S_IXUSR: 64,
  S_IRWXG: 56,
  S_IRGRP: 32,
  S_IWGRP: 16,
  S_IXGRP: 8,
  S_IRWXO: 7,
  S_IROTH: 4,
  S_IWOTH: 2,
  S_IXOTH: 1,
  COPYFILE_EXCL: 1,
  COPYFILE_FICLONE: 2,
  COPYFILE_FICLONE_FORCE: 4,
  UV_FS_O_FILEMAP: 0,
  UV_FS_SYMLINK_DIR: 1,
  UV_FS_SYMLINK_JUNCTION: 2,
  UV_FS_COPYFILE_EXCL: 1,
  UV_FS_COPYFILE_FICLONE: 2,
  UV_FS_COPYFILE_FICLONE_FORCE: 4,
  UV_DIRENT_UNKNOWN: 0,
  UV_DIRENT_FILE: 1,
  UV_DIRENT_DIR: 2,
  UV_DIRENT_LINK: 3,
  UV_DIRENT_FIFO: 4,
  UV_DIRENT_SOCKET: 5,
  UV_DIRENT_CHAR: 6,
  UV_DIRENT_BLOCK: 7,
} as const;

let nextFd = 3;

/**
 * Strict preflight probe for open-semantics entry points (openSync + flagged
 * read/write + access): only a true miss is `null`; ENOTDIR through a file
 * propagates (Node: `open 'plain.txt/deep'` → ENOTDIR). The non-throwing
 * `statSyncOrNull`/`existsSync` probes collapse that case to "missing" —
 * correct for the module resolver's candidate walk (ADR-0083), wrong here.
 */
export function statStrictOrNull(
  np: string,
): { isFile: boolean; isDirectory: boolean; mode?: number } | null {
  try {
    return syncMirror().statSync(np);
  } catch (err) {
    if (err instanceof VfsError && err.code === 'ENOENT') return null;
    throw err;
  }
}

/** The entry itself (a link not followed), or `null` for a miss. */
export function lstatOrNull(np: string): { isDirectory: boolean; isSymbolicLink?: boolean } | null {
  try {
    return syncMirror().lstatSync(np);
  } catch (err) {
    if (err instanceof VfsError && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

export function parseOpenFlags(flags: OpenFlags): ParsedOpenFlags {
  const numeric = typeof flags === 'number' ? flags : openFlagsFromString(flags);
  if (!Number.isInteger(numeric) || numeric < 0) throw fsError('EINVAL', undefined, 'open');

  // ADR-0153: classify flag bits. Behavioral flags rifty implements; inert flags are no-ops
  // on a regular VFS file (accepted, like Node); durability flags can't be honored (OPFS flush
  // is async/batched) → loud NotImplementedError at the syscall; anything else → EINVAL.
  const behavioral =
    constants.O_WRONLY |
    constants.O_RDWR |
    constants.O_CREAT |
    constants.O_EXCL |
    constants.O_TRUNC |
    constants.O_APPEND |
    constants.O_DIRECTORY |
    constants.O_NOFOLLOW;
  const inert =
    constants.O_NOCTTY | constants.O_NONBLOCK | constants.O_DIRECT | constants.O_NOATIME;
  const durability = constants.O_SYNC; // O_SYNC's bit pattern subsumes the O_DSYNC bit
  if ((numeric & ~(behavioral | inert | durability)) !== 0)
    throw fsError('EINVAL', undefined, 'open');
  if ((numeric & durability) !== 0) throw new NotImplementedError('fs.openSync.O_SYNC');

  const access = numeric & 3;
  if (access === 3) throw fsError('EINVAL', undefined, 'open');
  const writable = access === constants.O_WRONLY || access === constants.O_RDWR;
  const readable = access === constants.O_RDONLY || access === constants.O_RDWR;
  const truncate = (numeric & constants.O_TRUNC) !== 0;
  const append = (numeric & constants.O_APPEND) !== 0;
  if ((truncate || append) && !writable) throw fsError('EINVAL', undefined, 'open');

  return {
    readable,
    writable,
    create: (numeric & constants.O_CREAT) !== 0,
    exclusive: (numeric & constants.O_EXCL) !== 0,
    truncate,
    append,
    directory: (numeric & constants.O_DIRECTORY) !== 0,
    noFollow: (numeric & constants.O_NOFOLLOW) !== 0,
  };
}

function openFlagsFromString(flags: string): number {
  switch (flags) {
    case 'r':
      return constants.O_RDONLY;
    case 'r+':
      return constants.O_RDWR;
    case 'w':
      return constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC;
    case 'wx':
    case 'xw':
      return constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_EXCL;
    case 'w+':
      return constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC;
    case 'wx+':
    case 'xw+':
      return constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC | constants.O_EXCL;
    case 'a':
      return constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND;
    case 'ax':
    case 'xa':
      return constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_EXCL;
    case 'a+':
      return constants.O_RDWR | constants.O_CREAT | constants.O_APPEND;
    case 'ax+':
    case 'xa+':
      return constants.O_RDWR | constants.O_CREAT | constants.O_APPEND | constants.O_EXCL;
    case 'rs':
    case 'sr':
    case 'rs+':
    case 'sr+':
    case 'as':
    case 'sa':
    case 'as+':
    case 'sa+':
      throw new NotImplementedError('fs.openSync.O_SYNC');
    default:
      throw fsError('EINVAL', undefined, 'open');
  }
}

/**
 * Node open(2) preflight shared by `openSync` and the flagged
 * `readFileSync`/`writeFileSync`/`appendFileSync` branches (review 2026-07-05
 * handoff #2: four hand-rolled copies drifted — flagged directory reads fell
 * through to a read-shaped EISDIR, appendFile raised EISDIR where Node's
 * O_EXCL existence check wins with EEXIST). Check order matches Node:
 * EINVAL (O_CREAT|O_DIRECTORY, before any target inspection) →
 * EEXIST (O_CREAT|O_EXCL) → ENOTDIR (O_DIRECTORY on non-dir) → EISDIR
 * (writable/truncating a directory) → ENOENT (miss without O_CREAT); applies
 * the create/truncate open side effects. All failures are open-shaped.
 */
export function openPreflight(
  p: PathLike,
  parsed: ParsedOpenFlags,
  mode = masked(0o666),
): { existed: boolean } {
  const ps = pathToString(p);
  // O_CREAT|O_DIRECTORY is an invalid COMBINATION: EINVAL before any target
  // inspection — existing file, existing dir and missing target all EINVAL
  // (node v24, linux AND darwin; parity: fs/open-flag-target-matrix).
  if (parsed.create && parsed.directory) throw fsError('EINVAL', ps, 'open');
  const np = withSyscall('open', p, () => resolvePath(p));
  // A name given as a directory (`x/`): a create refuses it; else its final link is followed.
  const dirNamed = slashed(p);
  if (dirNamed && parsed.create) withSyscall('open', p, () => slashedCreate(np));
  // O_CREAT|O_EXCL: any entry at the name, a link (dangling too) included.
  if (parsed.create && parsed.exclusive && withSyscall('open', p, () => lstatOrNull(np)))
    throw fsError('EEXIST', ps, 'open');
  // O_NOFOLLOW: a link as the final name, dangling too (ADR-0596); a slashed name is followed.
  // With O_DIRECTORY the lookup's own demand for a directory refuses the link first.
  if (parsed.noFollow && !dirNamed && withSyscall('open', p, () => lstatOrNull(np))?.isSymbolicLink)
    throw fsError(parsed.directory ? 'ENOTDIR' : 'ELOOP', ps, 'open');
  // A create follows a final link: a body naming a directory refuses it (asked on a refusal only).
  const linkBody = parsed.create && !parsed.exclusive;
  const stat = withSyscall('open', p, () =>
    linkBody ? refusingLinkBodyCreate(np, () => statStrictOrNull(np)) : statStrictOrNull(np),
  );
  if (stat) {
    if ((parsed.directory || dirNamed) && !stat.isDirectory) throw fsError('ENOTDIR', ps, 'open');
    if (stat.isDirectory && (parsed.writable || parsed.truncate)) {
      throw fsError('EISDIR', ps, 'open');
    }
    if (parsed.truncate && stat.isFile) {
      withSyscall('open', p, () => syncMirror().writeFileSync(np, new Uint8Array()));
    }
  } else {
    if (!parsed.create || parsed.directory) throw fsError('ENOENT', ps, 'open');
    const create = () => syncMirror().writeFileSync(np, new Uint8Array(), mode);
    withSyscall('open', p, () => (linkBody ? refusingLinkBodyCreate(np, create) : create()));
  }
  return { existed: stat !== null };
}

export function resizeFile(path: string, len: number): void {
  assertNonNegativeInteger(len, 'len');
  const current = syncMirror().readFileBytesSync(path);
  const next = new Uint8Array(len);
  next.set(current.subarray(0, Math.min(current.byteLength, len)));
  syncMirror().writeFileSync(path, next);
}

export function writeBytesAt(record: FdRecord, bytes: Uint8Array, position: number | null): number {
  if (!record.writable) throw fsError('EBADF', undefined, 'write');
  if (bytes.byteLength === 0) return 0; // write(2): neither the file nor the offset changes
  // One positional store call (ADR-0576 §2); O_APPEND: at the end, whatever the position (Linux pwrite).
  const at = record.append ? null : (position ?? record.position);
  const end = onFdFile(record, 'write', (path) => syncMirror().writeFileRangeSync(path, bytes, at));
  if (position === null) record.position = end;
  return bytes.byteLength;
}

export function openSync(p: PathLike, flags: OpenFlags = 'r', mode?: number | string): number {
  const parsed = parseOpenFlags(flags);
  openPreflight(p, parsed, masked(parseFileMode(mode, 'mode', 0o666)));
  // The fd names what it opened: links on the way resolved now, as the kernel binds the inode.
  const real = withSyscall('open', p, () => syncMirror().realpathSync(resolvePath(p)));
  const fd = nextFd++;
  fdTable.set(fd, {
    path: real,
    readable: parsed.readable,
    writable: parsed.writable,
    append: parsed.append,
    position: 0,
  });
  return fd;
}

export function closeSync(fd: number): void {
  validatedFd(fd);
  if (fd === 0) {
    closeStdin();
    return;
  }
  if (!fdTable.delete(fd)) throw fsError('EBADF', undefined, 'close');
}

export function readSync(
  fd: number,
  buffer: Uint8Array,
  offset: number,
  length: number,
  position: ReadPosition,
): number;
export function readSync(fd: number, buffer: Uint8Array, options?: FdReadOptions): number;
export function readSync(
  fd: number,
  buffer: Uint8Array,
  offsetOrOptions: number | FdReadOptions = 0,
  length?: number,
  position?: ReadPosition,
): number {
  if (!(buffer instanceof Uint8Array)) throw new TypeError('buffer must be a Uint8Array');
  const offset =
    typeof offsetOrOptions === 'number' ? offsetOrOptions : (offsetOrOptions.offset ?? 0);
  const count =
    typeof offsetOrOptions === 'number'
      ? (length ?? buffer.byteLength - offset)
      : (offsetOrOptions.length ?? buffer.byteLength - offset);
  const rawPos =
    typeof offsetOrOptions === 'number' ? (position ?? null) : (offsetOrOptions.position ?? null);
  // Node's order: offset, position, then a zero length returns 0 before the fd
  // is touched (a write-only, closed or directory fd included), then bounds.
  assertNonNegativeInteger(offset, 'offset');
  assertNonNegativeInteger(count, 'length');
  const pos = readPositionOf(rawPos, count);
  if (count === 0) return 0;
  const record = fd === 0 ? null : getFd(fd, 'read');
  if (record && !record.readable) throw fsError('EBADF', undefined, 'read');
  checkedSliceBounds(buffer, offset, count);

  if (record === null) return readStdinSync(buffer, offset, count, pos);
  const start = pos ?? record.position;
  // One positional store call (ADR-0576); EISDIR comes from the store.
  const bytes = onFdFile(record, 'read', (path) =>
    syncMirror().readFileRangeSync(path, start, count),
  );
  buffer.set(bytes, offset);
  if (pos === null) record.position += bytes.byteLength;
  return bytes.byteLength;
}

export function writeSync(
  fd: number,
  buffer: Uint8Array,
  offset?: number,
  length?: number,
  position?: number | null,
): number;
export function writeSync(
  fd: number,
  str: string,
  position?: number | null,
  encoding?: Encoding,
): number;
export function writeSync(
  fd: number,
  data: Uint8Array | string,
  offsetOrPosition?: number | null | FdReadOptions,
  lengthOrEncoding?: number | Encoding,
  position?: number | null,
): number {
  const record = fd === 1 || fd === 2 ? null : getFd(fd, 'write');
  if (typeof data === 'string') {
    const pos = writePositionOf(offsetOrPosition);
    const enc = typeof lengthOrEncoding === 'string' ? lengthOrEncoding : 'utf8';
    // Node writes a string natively (`binding.writeString`): no pool.
    const bytes = unpooledFromString(data, enc);
    return record === null ? writeStdio(fd, bytes, pos) : writeBytesAt(record, bytes, pos);
  }
  if (!isView(data)) throw new TypeError('data must be a string or Uint8Array');
  let [offset, length, at] = [offsetOrPosition, lengthOrEncoding as unknown, position as unknown];
  // Node: an object — `null` too — is the options form; what follows it is not read.
  if (typeof offset === 'object')
    ({
      offset = 0,
      length = data.byteLength - (offset as number),
      position: at = null,
    } = offset ?? {});
  const from = (offset ?? 0) as number;
  const count = typeof length === 'number' ? length : data.byteLength - from;
  const pos = writePositionOf(at);
  checkedSliceBounds(data, from, count);
  const bytes = bytesOf(data, from, count);
  return record === null ? writeStdio(fd, bytes, pos) : writeBytesAt(record, bytes, pos);
}

export function fstatSync(fd: number, options?: StatOptions): Stats | BigIntStats {
  if (fd === 0) return shapeStats(statStdin(), options);
  const record = getFd(fd, 'fstat');
  const vs = onFdFile(record, 'fstat', (path) => syncMirror().statSync(path));
  return shapeStats(new Stats(vs), options);
}

/** Node's: `len` an integer, below 0 is 0. */
export function ftruncateSync(fd: number, len: unknown = 0): void {
  const size = Math.max(0, validatedInteger(len, 'len'));
  const record = getFd(fd, 'ftruncate');
  // Node: ftruncate on a non-writable fd (read-only file OR directory) is
  // EINVAL, not EBADF (probed v24, review 2026-07-05 handoff #3).
  if (!record.writable) throw fsError('EINVAL', undefined, 'ftruncate');
  onFdFile(record, 'ftruncate', (path) => resizeFile(path, size));
}

// `fs.futimesSync` — resolve the fd → path via the fd table and delegate to VFS
// utimes. `EBADF` (syscall `futime`, matching Node) on an unknown fd.
export function futimesSync(fd: number, atime: number | Date, mtime: number | Date): void {
  const record = getFd(fd, 'futime');
  const times = utimesArgs(atime, mtime);
  onFdFile(record, 'futime', (path) => setTimes(path, times));
}

/** The async forms' I/O: times converted at their call (Node's `toUnixTimestamp`). */
export function futimesAt(fd: number, times: [number, number]): void {
  onFdFile(getFd(fd, 'futime'), 'futime', (path) => setTimes(path, times));
}
