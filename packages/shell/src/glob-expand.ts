/**
 * Single-segment pathname (glob) expansion (ADR-0091 part 2).
 *
 * Splits one unquoted word into:
 * - optional trailing `/` run (directory-only filter, following symlinks, emitting one `/`),
 * - `dirPrefix` (empty for cwd, else through the last `/` of the stem — preserving `'/'` for
 *   root-anchored globs like `/*`, `'//'` for `//*`, `'d/'` for `d/*`),
 * - final pattern `seg`.
 *
 * Multi-segment globs (metacharacters in `dirPrefix`) pass through literally without half-expanding.
 * Dotfiles match only when `seg` starts with `.` (bash). Zero matches or a walk error returns
 * `[word]` verbatim (bash nullglob-off). Matches are byte-sorted (`LC_ALL=C`).
 */

import type { FsSync } from '@riftydev/vfs';
import { hasGlobMeta, matchSegment } from './commands/_glob.ts';
import { enc, isWalkErrno, resolve } from './commands/_shared.ts';

function compareUtf8Bytes(a: string, b: string): number {
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.min(ba.length, bb.length);
  for (let i = 0; i < len; i++) {
    const diff = ba[i]! - bb[i]!;
    if (diff !== 0) return diff;
  }
  return ba.length - bb.length;
}

function isDirectoryTarget(fs: FsSync, path: string): boolean {
  try {
    return fs.statSyncOrNull(path)?.isDirectory === true;
  } catch (err) {
    if (isWalkErrno(err)) return false;
    throw err;
  }
}

export function expandGlob(word: string, cwd: string, fs: FsSync): string[] {
  const trailingSlash = word.endsWith('/');
  const stem = trailingSlash ? word.replace(/\/+$/, '') : word;
  if (stem === '') return [word];

  const slash = stem.lastIndexOf('/');
  const dirPrefix = slash === -1 ? '' : stem.slice(0, slash + 1);
  const seg = slash === -1 ? stem : stem.slice(slash + 1);

  // Multi-segment globs (glob in a non-final segment) pass through literally, never half-expanded.
  if (hasGlobMeta(dirPrefix) || !hasGlobMeta(seg)) return [word];

  const dir = resolve(cwd, dirPrefix === '' ? '.' : dirPrefix);
  const includeDot = seg.startsWith('.');

  let entries: readonly { name: string }[];
  try {
    entries = fs.readdirSync(dir);
  } catch (err) {
    if (isWalkErrno(err)) return [word];
    throw err;
  }

  const matches: string[] = [];
  for (const entry of entries) {
    if (!includeDot && entry.name.startsWith('.')) continue;
    if (!matchSegment(seg, entry.name)) continue;
    if (trailingSlash) {
      const entryPath = dir === '/' ? `/${entry.name}` : `${dir}/${entry.name}`;
      if (!isDirectoryTarget(fs, entryPath)) continue;
    }
    matches.push(`${dirPrefix}${entry.name}${trailingSlash ? '/' : ''}`);
  }
  if (matches.length === 0) return [word];
  matches.sort(compareUtf8Bytes);
  return matches;
}
