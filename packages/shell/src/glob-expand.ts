/**
 * Single-segment pathname (glob) expansion (ADR-0091 part 2).
 *
 * Splits one word token (with per-character quoting provenance) into:
 * - optional trailing `/` run (directory-only filter, following symlinks, emitting one `/`),
 * - `dirPrefix` (empty for cwd, else through the last `/` of the stem — preserving `'/'` for
 *   root-anchored globs like `/*`, `'//'` for `//*`, `'d/'` for `d/*`),
 * - final pattern `seg`.
 *
 * Multi-segment globs (unquoted metacharacters in `dirPrefix`) pass through literally without
 * half-expanding; quoted metacharacters in `dirPrefix` (e.g. `'[a]'/*`) are literal directory
 * names. Dotfiles match only when `seg` starts with `.` (or unquoted `\.`). Zero matches or a
 * walk error returns `[word]` verbatim (bash nullglob-off). Matches are sorted by UTF-8 bytes
 * (equivalent to Unicode code-point order under `C.UTF-8`).
 */

import type { FsSync } from '@riftydev/vfs';
import {
  type GlobPattern,
  hasGlobMeta,
  isUnquotedPatternChar,
  matchSegment,
} from './commands/_glob.ts';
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

function unescapeDirPrefix(prefix: string, quoted: readonly boolean[] | undefined): string {
  let out = '';
  for (let i = 0; i < prefix.length; i++) {
    if (isUnquotedPatternChar(quoted, i) && prefix[i] === '\\' && i + 1 < prefix.length) {
      out += prefix[++i]!;
    } else {
      out += prefix[i]!;
    }
  }
  return out;
}

export function expandGlob(token: GlobPattern, cwd: string, fs: FsSync): string[] {
  const { value: word, quotedChars } = token;
  if (!hasGlobMeta(token)) return [word];

  const trailingSlash = word.endsWith('/');
  let stemEnd = word.length;
  while (trailingSlash && stemEnd > 0 && word[stemEnd - 1] === '/') stemEnd--;
  if (stemEnd === 0) return [word];

  const stem = word.slice(0, stemEnd);
  const slash = stem.lastIndexOf('/');
  const rawDirPrefix = slash === -1 ? '' : stem.slice(0, slash + 1);
  const dirPrefixQuoted = slash === -1 ? undefined : quotedChars?.slice(0, slash + 1);
  const seg = slash === -1 ? stem : stem.slice(slash + 1);
  const segQuoted =
    slash === -1 ? quotedChars?.slice(0, stemEnd) : quotedChars?.slice(slash + 1, stemEnd);

  // Multi-segment globs (unquoted glob in a non-final segment) pass through literally.
  if (
    hasGlobMeta({ value: rawDirPrefix, quotedChars: dirPrefixQuoted }) ||
    !hasGlobMeta({ value: seg, quotedChars: segQuoted })
  ) {
    return [word];
  }

  const dirPrefix = unescapeDirPrefix(rawDirPrefix, dirPrefixQuoted);
  const dir = resolve(cwd, dirPrefix === '' ? '.' : dirPrefix);
  const includeDot =
    seg.startsWith('.') || (seg.startsWith('\\.') && isUnquotedPatternChar(segQuoted, 0));

  let entries: readonly { name: string }[];
  try {
    entries = fs.readdirSync(dir);
  } catch (err) {
    if (isWalkErrno(err)) return [word];
    throw err;
  }

  const segPattern: GlobPattern = { value: seg, quotedChars: segQuoted };
  const matches: string[] = [];
  for (const entry of entries) {
    if (!includeDot && entry.name.startsWith('.')) continue;
    if (!matchSegment(segPattern, entry.name)) continue;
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
