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
  return str.endsWith('/') && /[^/]/.test(str);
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
 * Resolve a user-facing fs path: relative names anchor at the runtime's cwd
 * (process.cwd(), default '/workspace'). `.`, empty parts and a `..` at the root
 * go; a `..` after a name stays — the kernel resolves it after the links before
 * it (the VFS link view does, ADR-0596). The syncMirror always sees absolute paths.
 */
export function resolvePath(p: PathLike): string {
  const str = pathToString(p);
  const absolute = isAbsolute(str) ? str : `${getProcessCwd()}/${str}`;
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
