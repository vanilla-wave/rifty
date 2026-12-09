/**
 * Path kit shared by every `node:fs` surface (fs.ts, fs-streams.ts, fs-watch.ts):
 * one `PathLike` → string coercion and ONE cwd-anchored resolution. Extracted
 * from fs.ts (review 2026-07-05) after `createReadStream('data.txt')` skipped
 * cwd resolution and silently hit `/data.txt` — any fs entry point that does
 * its own path handling instead of importing this kit recreates that bug.
 */

import { bytesToString } from '@riftydev/io';
import { isAbsolute, normalizePath } from '@riftydev/vfs';
import { URLConstructor, fileURLToPathPosix } from '../internal/posix-file-url.ts';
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
