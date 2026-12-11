/**
 * `node:fs` members that act on a directory entry's name: `mkdir`, `unlink`, `rmdir`, `rm`,
 * `rename` (the callback/promise forms run these). Linux's walk is the VFS link view's; these add
 * each call's own demands on the final name (kind, a trailing slash, Node's own steps).
 */
import { type FsStat, VfsError, type VfsErrorCode, dirname } from '@riftydev/vfs';
import { invalidArgType } from '../internal/node-received.ts';
import { toNodeFsError, withSyscall } from './fs-errors.ts';
import { lstatOrNull } from './fs-fd-sync.ts';
import { lstatImpl } from './fs-links.ts';
import { asked, followedPath, pathToString, resolvePath, slashed, slashedDir } from './fs-path.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { publicNodeProcess } from './process-public.ts';
import { masked, parseFileMode } from './process-umask.ts';

export interface MkdirOptions {
  recursive?: boolean;
  mode?: number | string;
}

export interface RmOptions {
  recursive?: boolean;
  force?: boolean;
}

/** `later`: the callback/promise form, Node's `MKDirpAsync`. */
export function mkdirSync(
  p: string,
  opts?: MkdirOptions | number | string,
  later = false,
): string | undefined {
  const o: MkdirOptions & { mode?: unknown } =
    typeof opts === 'object' && opts !== null ? opts : { mode: opts };
  // `mkdir(2)` keeps the sticky bit, never setuid/setgid from the mode.
  const mode =
    masked(parseFileMode(o.mode, typeof opts === 'object' ? 'options.mode' : 'mode', 0o777)) &
    0o1777;
  if (o.recursive) return withSyscall('mkdir', p, () => mkdirp(pathToString(p), mode, later));
  withSyscall('mkdir', p, () => syncMirror().mkdirSync(resolvePath(p), { recursive: false, mode }));
  return undefined;
}

/** One `mkdir(2)`: its error's code, or `null`. */
function mkdirCode(path: string, mode: number): VfsErrorCode | null {
  try {
    syncMirror().mkdirSync(resolvePath(path), { recursive: false, mode });
    return null;
  } catch (error) {
    if (error instanceof VfsError) return error.code;
    throw error;
  }
}

// Node's list less ENOSPC, which no VFS store reports.
const MKDIRP_FATAL: readonly VfsErrorCode[] = ['EACCES', 'ENOTDIR', 'EPERM'];

/**
 * Node's `MKDirpSync` (src/node_file.cc) over the path as given: `mkdir` each name, a missing
 * parent (`ENOENT`) first made by cutting the string at its last `/` — so a name before a `..` is
 * made too — and an existing entry `stat`ed: a directory (a link to one followed) is passed, else
 * `EEXIST` (`ENOTDIR` when more remain), a dangling link `ENOENT`. Returns the first directory
 * made, as Node spells it.
 *
 * `later`: `MKDirpAsync`, the same walk but its error names the step's path, and an `EEXIST` with
 * names remaining whose `stat` fails is `ENOTDIR` (a dangling link where a directory goes).
 */
function mkdirp(given: string, mode: number, later: boolean): string | undefined {
  function fail(code: VfsErrorCode, at: string): never {
    const error = new VfsError(code, at);
    throw later ? toNodeFsError(error, 'mkdir', at) : error;
  }
  const pending = [given];
  let first: string | undefined;
  while (pending.length > 0) {
    const next = pending.pop() as string;
    let code = mkdirCode(next, mode);
    for (;;) {
      if (code === null) {
        first ??= next;
        break;
      }
      if (MKDIRP_FATAL.includes(code)) fail(code, next);
      if (code === 'ENOENT') {
        const cut = next.lastIndexOf('/');
        const dir = cut < 0 ? next : next.slice(0, cut);
        if (dir !== next) pending.push(next, dir);
        else if (pending.length === 0) {
          code = 'EEXIST';
          continue;
        }
        break;
      }
      // Anything else (`EEXIST`, `ELOOP`): what the name is, followed.
      let st: FsStat;
      try {
        st = syncMirror().statSync(followedPath(next));
      } catch (error) {
        if (!(error instanceof VfsError)) throw error;
        fail(later && code === 'EEXIST' && pending.length > 0 ? 'ENOTDIR' : error.code, next);
      }
      if (!st.isDirectory)
        fail(code === 'EEXIST' && pending.length > 0 ? 'ENOTDIR' : 'EEXIST', next);
      break;
    }
  }
  return first;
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
    if (slashed(p)) {
      // `unlink(2)` with a trailing slash: the final name unfollowed, and no non-directory.
      throw new VfsError(syncMirror().lstatSync(np).isDirectory ? 'EISDIR' : 'ENOTDIR', np);
    }
    if (lstatOrNull(np)?.isDirectory) throw new VfsError('EISDIR', np);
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
  const force = opts?.force === true;
  const recursive = opts?.recursive === true;
  const ps = pathToString(p);
  // Node's `validateRmOptionsSync`: `lstatSync` (a trailing slash follows), missing tolerated with
  // `force`, a directory refused without `recursive` — skipped for `force` with `recursive`.
  if (!force || !recursive) {
    if (lstatImpl(p, { throwIfNoEntry: !force })?.isDirectory() && !recursive) throw isDir(ps);
  }
  const code = removed(p, recursive);
  if (code !== null) throw rmError(code, ps);
}

const isDir = (ps: string): Error =>
  Object.assign(new Error(`Path is a directory: rm returned EISDIR (is a directory) ${ps}`), {
    name: 'SystemError',
    code: 'ERR_FS_EISDIR',
    errno: 21,
    syscall: 'rm',
    path: ps,
  });

const codeOfNode = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;

/**
 * `rm`/`promises.rm`: Node's `validateRmOptions` (`lstat` always, `force` tolerating only a
 * missing name), then its JS `rimraf` (lib/internal/fs/rimraf.js) — each step a call of its own.
 */
export function rmLater(p: string, opts?: RmOptions): void {
  rmOptionsOf(opts);
  const ps = pathToString(p);
  let dir = false;
  try {
    dir = lstatImpl(p, {})?.isDirectory() === true;
  } catch (error) {
    if (!(opts?.force === true && codeOfNode(error) === 'ENOENT')) throw error;
  }
  if (dir && opts?.recursive !== true) throw isDir(ps);
  rimraf(ps);
}

function rimraf(path: string): void {
  try {
    let dir = false;
    try {
      dir = lstatImpl(path, {})?.isDirectory() === true;
    } catch (error) {
      if (codeOfNode(error) === 'ENOENT') return;
    }
    if (dir) {
      rimrafDir(path, null);
      return;
    }
    try {
      unlinkSync(path);
    } catch (error) {
      const code = codeOfNode(error);
      if (code !== 'EISDIR' && code !== 'EPERM') throw error;
      rimrafDir(path, error);
    }
  } catch (error) {
    if (codeOfNode(error) !== 'ENOENT') throw error;
  }
}

/** `_rmdir`: not empty → its children first; `ENOTDIR` → the error that led here, if any. */
function rimrafDir(path: string, original: unknown): void {
  try {
    rmdirSync(path);
  } catch (error) {
    const code = codeOfNode(error);
    if (code === 'ENOTDIR') {
      if (original !== null) throw original;
      return;
    }
    if (code !== 'ENOTEMPTY' && code !== 'EEXIST' && code !== 'EPERM') throw error;
    const names = withSyscall('scandir', path, () => syncMirror().readdirSync(resolvePath(path)));
    for (const { name } of names) rimraf(`${path}/${name}`);
    rmdirSync(path);
  }
}

type Code = VfsErrorCode;

/** The code of a VFS call's error, or `null`; anything not a `VfsError` thrown on. */
function codeOf(call: () => void): Code | null {
  try {
    call();
    return null;
  } catch (error) {
    if (error instanceof VfsError) return error.code;
    throw error;
  }
}

/** A path ending in a `..` after a name: its walk differs once names before it go. */
const climbs = (np: string): boolean => np.split('/').includes('..');

/**
 * Node's `binding.rmSync` (src/node_file.cc): `symlink_status` (a walk's `ENOENT`/`ENOTDIR` is
 * nothing to remove; any other error still goes on to the removal, which meets it), then libstdc++
 * `remove_all` or `remove`; `ENOENT` from them is done too.
 */
function removed(p: string, recursive: boolean): Code | null {
  let np = '';
  let dirNamed = false;
  const status = codeOf(() => {
    ({ entry: np, slashed: dirNamed } = asked(p));
    if (dirNamed) slashedDir(np);
    else syncMirror().lstatSync(np);
  });
  if (status === 'ENOENT' || status === 'ENOTDIR') return null;
  let code: Code | null;
  if (!recursive) code = removeOne(np, dirNamed);
  else if (dirNamed || status !== null || climbs(np) || np.endsWith('/.'))
    code = removeAll(np, dirNamed);
  // A plain path: the store's own walk removes the same entries.
  else code = codeOf(() => syncMirror().rmSync(np, { recursive: true }));
  return code === 'ENOENT' ? null : code;
}

/**
 * libstdc++ `remove_all`: the path opened as a directory without following its final link (a
 * trailing slash follows it) — `ENOTDIR`/`ELOOP` there mean "not a directory" — its entries
 * removed relative to the directory opened (`unlinkat` on its fd: where it is, not its name), then
 * the path itself by name, walked again.
 */
function removeAll(path: string, dirNamed: boolean): Code | null {
  let opened: string | null = null;
  const code = codeOf(() => {
    const st = dirNamed ? syncMirror().statSync(path) : syncMirror().lstatSync(path);
    if (st.isDirectory) opened = syncMirror().realpathSync(path);
  });
  if (code === 'ENOENT') return null;
  if (code !== null && code !== 'ENOTDIR' && code !== 'ELOOP') return code;
  if (opened !== null) {
    const dir: string = opened;
    for (const entry of syncMirror().readdirSync(dir)) {
      const child = dir === '/' ? `/${entry.name}` : `${dir}/${entry.name}`;
      const failed = codeOf(() => syncMirror().rmSync(child, { recursive: true }));
      if (failed !== null && failed !== 'ENOENT') return failed;
    }
  }
  return removeOne(path, dirNamed);
}

/** C `remove(3)`: `unlink(2)`, a directory then `rmdir(2)`. */
function removeOne(path: string, dirNamed: boolean): Code | null {
  const unlinked = codeOf(() => {
    const last = path.slice(path.lastIndexOf('/') + 1);
    const st = syncMirror().lstatSync(path);
    if (st.isDirectory || last === '..') throw new VfsError('EISDIR', path);
    if (dirNamed) throw new VfsError('ENOTDIR', path);
    syncMirror().rmSync(path, {});
  });
  if (unlinked !== 'EISDIR') return unlinked;
  return codeOf(() => {
    // `rmdir(2)` of a final `..`: `ENOTEMPTY`, of a final `.`: `EINVAL`, once its walk holds.
    if (path.endsWith('/..') || path.endsWith('/.')) {
      syncMirror().statSync(path);
      throw new VfsError(path.endsWith('/.') ? 'EINVAL' : 'ENOTEMPTY', path);
    }
    syncMirror().rmSync(path, {});
  });
}

/** glibc's `strerror`, for the codes `rm` reports as Node's "Unknown error". */
const STRERROR: Partial<Record<Code, string>> = {
  ELOOP: 'Too many levels of symbolic links',
  EBUSY: 'Device or resource busy',
  EINVAL: 'Invalid argument',
  EISDIR: 'Is a directory',
  EEXIST: 'File exists',
  EIO: 'Input/output error',
  EROFS: 'Read-only file system',
  EXDEV: 'Invalid cross-device link',
  EDQUOT: 'Disk quota exceeded',
};

/** `env->ThrowErrnoException(errno, "rm", message, path)` as `binding.rmSync` raises it. */
function rmError(code: Code, ps: string): Error {
  const known: Partial<Record<Code, [number, string]>> = {
    EPERM: [1, 'Operation not permitted'],
    ENOTEMPTY: [39, 'Directory not empty'],
    ENOTDIR: [20, 'Not a directory'],
    EACCES: [13, 'Permission denied'],
  };
  const [errno, name, message] = known[code]
    ? [known[code][0], code, `${known[code][1]}: ${ps}`]
    : [-4094, '', `Unknown error: ${STRERROR[code] ?? code}`];
  return Object.assign(new Error(`${name}, ${message} '${ps}'`), {
    errno,
    code: name,
    syscall: 'rm',
    path: ps,
  });
}

/** The processes DEP0147 was emitted in (a realm may run several runtimes). */
const rmdirWarned = new WeakSet<object>();

/** Node's `emitRecursiveRmdirWarning`: DEP0147, once per process. */
function recursiveRmdirWarning(): void {
  const process = publicNodeProcess() as {
    emitWarning: (message: string, type: string, code: string) => void;
  };
  if (rmdirWarned.has(process)) return;
  rmdirWarned.add(process);
  process.emitWarning(
    'In future versions of Node.js, fs.rmdir(path, { recursive: true }) will be removed. Use fs.rm(path, { recursive: true }) instead',
    'DeprecationWarning',
    'DEP0147',
  );
}

/**
 * `rmdir`/`promises.rmdir` (Node 24), at the call: DEP0147 for `recursive`. The returned operation:
 * the callback form's `validateRmOptions` `lstat`s, the promise form `stat`s (an error is the
 * call's); a directory then goes to the JS `rimraf`, anything else to `rmdir(2)`.
 */
export function rmdirLater(r: { path: string; recursive: boolean; promise: boolean }): () => void {
  const { path: p, recursive, promise } = r;
  if (recursive) recursiveRmdirWarning();
  return () => {
    if (recursive) {
      const dir = promise
        ? withSyscall('stat', p, () => syncMirror().statSync(followedPath(p))).isDirectory
        : lstatImpl(p, undefined)?.isDirectory() === true;
      if (dir) return rimraf(pathToString(p));
    }
    rmdirSync(p);
  };
}

export function rmdirSync(p: string, opts?: { recursive?: boolean }): void {
  // Node 24 (deprecated `recursive`): `validateRmOptionsSync(…, expectDir)` — `lstat` (a trailing
  // slash follows) — then a directory goes as `rm -r`, anything else on to `rmdir(2)`.
  if (opts?.recursive) recursiveRmdirWarning();
  if (opts?.recursive && lstatImpl(p, undefined)?.isDirectory()) {
    const code = removed(p, true);
    if (code !== null) throw rmError(code, pathToString(p));
    return;
  }
  withSyscall('rmdir', p, () => {
    const { entry: np, name } = asked(p);
    // `rmdir(2)` of the root: `EBUSY`; of a final `.`: `EINVAL`, of a final `..`: `ENOTEMPTY`, once
    // its walk holds.
    if (name === '') throw new VfsError('EBUSY', np);
    if (name === '.' || name === '..') {
      syncMirror().statSync(np);
      throw new VfsError(name === '.' ? 'EINVAL' : 'ENOTEMPTY', np);
    }
    // Node parity: rmdir on a non-directory is ENOTDIR — the shared rmSync
    // backend happily unlinks files, which would silently DELETE them here.
    const st = lstatOrNull(np);
    if (st && !st.isDirectory) throw new VfsError('ENOTDIR', np);
    syncMirror().rmSync(np, {});
  });
}

export function renameSync(src: string, dst: string): void {
  // ADR-0090: native VFS rename — atomic-where-possible and mtime-preserving
  // (the prior read+write+rm restamped mtime and copied subtrees).
  withSyscall(
    'rename',
    src,
    () => {
      const from = resolvePath(src);
      const to = resolvePath(dst);
      // `rename(2)`: both directories walked, then a slash on either name demands the source
      // (unfollowed) be a directory.
      if (slashed(src) || slashed(dst)) {
        slashedDir(dirname(from));
        slashedDir(dirname(to));
        if (!syncMirror().lstatSync(from).isDirectory) throw new VfsError('ENOTDIR', from);
      }
      syncMirror().renameSync(from, to);
    },
    pathToString(dst),
  );
}
