/**
 * `node:fs` members that act on a directory entry's name: `mkdir`, `unlink`, `rmdir`, `rm`,
 * `rename` (the callback/promise forms run these). Linux's walk is the VFS link view's; these add
 * each call's own demands on the final name (kind, a trailing slash, Node's own steps).
 */
import { VfsError, type VfsErrorCode, dirname } from '@riftydev/vfs';
import { invalidArgType } from '../internal/node-received.ts';
import { withSyscall } from './fs-errors.ts';
import { lstatOrNull } from './fs-fd-sync.ts';
import { followedPath, pathToString, resolvePath, slashed, slashedDir } from './fs-path.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { masked, parseFileMode } from './process-umask.ts';

export interface MkdirOptions {
  recursive?: boolean;
  mode?: number | string;
}

export interface RmOptions {
  recursive?: boolean;
  force?: boolean;
}

export function mkdirSync(p: string, opts?: MkdirOptions | number | string): string | undefined {
  const o: MkdirOptions & { mode?: unknown } =
    typeof opts === 'object' && opts !== null ? opts : { mode: opts };
  // `mkdir(2)` keeps the sticky bit, never setuid/setgid from the mode.
  const mode =
    masked(parseFileMode(o.mode, typeof opts === 'object' ? 'options.mode' : 'mode', 0o777)) &
    0o1777;
  if (o.recursive) return withSyscall('mkdir', p, () => mkdirp(pathToString(p), mode));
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
 */
function mkdirp(given: string, mode: number): string | undefined {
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
      if (MKDIRP_FATAL.includes(code)) throw new VfsError(code, next);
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
      const st = syncMirror().statSync(followedPath(next));
      if (!st.isDirectory)
        throw new VfsError(code === 'EEXIST' && pending.length > 0 ? 'ENOTDIR' : 'EEXIST', next);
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
  const np = resolvePath(p);
  // Node's rm refuses ANY directory without `recursive` — ERR_FS_EISDIR, a
  // JS-layer SystemError (POSITIVE errno, message embeds the path AS PASSED).
  // `force` does not suppress it, and a non-empty dir is the SAME error, not
  // ENOTEMPTY (probed v24). Parity: fs/error-shape-errno-syscall.
  if (!opts?.recursive && lstatOrNull(np)?.isDirectory) {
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
    const st = lstatOrNull(np);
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
