/**
 * Path kit shared by every `node:fs` surface (fs.ts, fs-streams.ts, fs-watch.ts):
 * one `PathLike` → string coercion and ONE cwd-anchored resolution. Extracted
 * from fs.ts (review 2026-07-05) after `createReadStream('data.txt')` skipped
 * cwd resolution and silently hit `/data.txt` — any fs entry point that does
 * its own path handling instead of importing this kit recreates that bug.
 */

import { bytesToString } from '@riftydev/io';
import { type FsStat, VfsError, isAbsolute, normalizePath } from '@riftydev/vfs';
import { URLConstructor, fileURLToPathPosix } from '../internal/posix-file-url.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { getProcessCwd } from './process.ts';

export type PathLike = string | URL | Uint8Array;

export function pathToString(p: PathLike): string {
  const str = pathText(p);
  // Node's `nullCheck`: a NUL never reaches the filesystem (ERR_INVALID_ARG_VALUE).
  if (str.includes('\0')) {
    const shown = `'${str.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\0', '\\x00')}'`;
    throw Object.assign(
      new TypeError(
        `The argument 'path' must be a string, Uint8Array, or URL without null bytes. Received ${shown}`,
      ),
      { code: 'ERR_INVALID_ARG_VALUE' },
    );
  }
  return str;
}

function pathText(p: PathLike): string {
  if (typeof p === 'string') return p;
  if (p instanceof URLConstructor) return fileURLToPathPosix(p);
  if (p instanceof Uint8Array) return bytesToString(p, 'utf8'); // a leading BOM is a name char
  throw new TypeError('fs path must be string, Buffer, or URL');
}

/**
 * A path ending in `/` after a name: Linux takes its final name as a directory — a link there
 * followed (even by `lstat`/`O_NOFOLLOW`), anything but a directory `ENOTDIR`, a create `EISDIR`.
 * {@link resolvePath} drops the slash; each member that acts on the final name asks this.
 */
export function slashed(p: PathLike): boolean {
  const str = pathToString(p);
  // After a final `.`/`..` a slash changes nothing: that name is a directory already.
  if (!str.endsWith('/') || !/[^/]/.test(str)) return false;
  const last = finalName(str);
  return last !== '.' && last !== '..';
}

/** The last name of `str`, trailing slashes dropped (string cuts: a guest may replace `RegExp` methods). */
function finalName(str: string): string {
  let end = str.length;
  while (end > 0 && str[end - 1] === '/') end--;
  return str.slice(str.lastIndexOf('/', end - 1) + 1, end);
}

/** A slashed path's final name followed: a directory's stat, else `ENOTDIR` (the walk's own errors as they are). */
export function slashedDir(np: string): FsStat {
  const st = syncMirror().statSync(np);
  if (!st.isDirectory) throw new VfsError('ENOTDIR', np);
  return st;
}

/** {@link resolvePath} for a member that follows its final name: a slashed one must be a directory. */
export function followedPath(p: PathLike): string {
  const np = resolvePath(p);
  if (slashed(p)) slashedDir(np);
  return np;
}

/**
 * A create through a slashed path (`open(O_CREAT)`, a copy's dest): the walk to its directory, then
 * `EISDIR` — whatever the final name is.
 */
export function slashedCreate(np: string): never {
  const at = np.lastIndexOf('/');
  slashedDir(at <= 0 ? '/' : np.slice(0, at));
  throw new VfsError('EISDIR', np);
}

/**
 * `open(O_CREAT)` without `O_EXCL` follows a final link; when the body of the last one names a
 * directory (`file/`, `x/.`) Linux refuses the create ({@link slashedCreate} at that body). Asked
 * only once the store refused the open (`ENOTDIR`/`ENOENT` at the body): no call on success.
 */
export function refusingLinkBodyCreate<T>(np: string, call: () => T): T {
  try {
    return call();
  } catch (error) {
    refuseDirNamedBody(np);
    throw error;
  }
}

function refuseDirNamedBody(np: string): void {
  let at = np;
  for (let hops = 0; hops < LINK_HOPS; hops++) {
    let st: FsStat;
    try {
      st = syncMirror().lstatSync(at);
    } catch {
      return; // the open's own error stands
    }
    if (!st.isSymbolicLink) return;
    const body = syncMirror().readlinkSync(at);
    const up = at.slice(0, Math.max(at.lastIndexOf('/'), 1));
    const next = resolvePath(
      body.startsWith('/') ? body : `${syncMirror().realpathSync(up)}/${body}`,
    );
    if (body.endsWith('/') || body === '.' || body.endsWith('/.')) slashedCreate(next);
    at = next;
  }
}

const LINK_HOPS = 40;

/**
 * Resolve a user-facing fs path: relative names anchor at the runtime's cwd
 * (process.cwd(), default '/workspace'). `.`, empty parts and a `..` at the root
 * go; a `..` after a name stays — the kernel resolves it after the links before
 * it (the VFS link view does, ADR-0596) — and so does a final `.` (`x/.`: the directory
 * `x` names, which it must be). The syncMirror always sees absolute paths.
 */
export function resolvePath(p: PathLike): string {
  const str = pathToString(p);
  const resolved = walkedPath(isAbsolute(str) ? str : `${getProcessCwd()}/${str}`);
  return resolved !== '/' && (str.endsWith('.') || str.endsWith('/')) && finalName(str) === '.'
    ? `${resolved}/.`
    : resolved;
}

function walkedPath(absolute: string): string {
  // Fast path: no `..` part — the lexical form is the physical one.
  if (!absolute.includes('..')) return normalizePath(absolute);
  const kept: string[] = [];
  let dotDot = false;
  for (const part of absolute.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (kept.length === 0) continue;
      dotDot = true;
    }
    kept.push(part);
  }
  return dotDot ? `/${kept.join('/')}` : normalizePath(absolute);
}
