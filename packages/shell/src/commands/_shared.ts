/**
 * Helpers shared by per-command builtin modules: path resolution + reusable
 * Text{En,De}coder instances. Kept allocation-free across commands.
 */

import {
  type FsStat,
  type FsSync,
  VfsError,
  type VfsMutationGuard,
  type VfsMutationIntent,
  guardVfsMutations,
  isAbsolute,
  syncMirror,
} from '@riftydev/vfs';
import { type LinkResolvingFsSync, linkView, walkPath } from '@riftydev/vfs/internal';
import type { CommandContext, StdinReader } from '../types.ts';

/**
 * A command's instance-local namespace, preserving direct builtin callers. Always a view that
 * follows links (ADR-0596): an injected raw store would answer `ELINK`.
 */
export function commandFileSystem(ctx: Pick<CommandContext, 'fileSystem'>): LinkResolvingFsSync {
  return linkView(ctx.fileSystem ?? syncMirror());
}

/** Linux default umask: the shell's commands create as a login shell does. */
export const SHELL_UMASK = 0o022;

/**
 * Absolutize `p` against `cwd` (no-op if already absolute) for the namespace to walk: a `..` after a
 * name stays for the link view to take physically, as Linux does (`cat link/../f`, ADR-0596). The
 * empty operand names nothing (path_resolution(7), as vfs `askedPath`): `ENOENT`, never the cwd.
 */
export function resolve(cwd: string, p: string): string {
  if (p === '') throw new VfsError('ENOENT', p);
  return walkPath(isAbsolute(p) ? p : `${cwd}/${p}`);
}

/**
 * {@link resolve}, or the error it refuses the operand with: for a command that declares its
 * mutations up front and reports the operand in its turn.
 */
export function operandPath(cwd: string, p: string): string | VfsError {
  try {
    return resolve(cwd, p);
  } catch (e) {
    if (e instanceof VfsError) return e;
    throw e;
  }
}

/** `guardVfsMutations`; operands that all named nothing mutate nothing: no batch to guard. */
export function guardOperands<T>(
  guard: VfsMutationGuard | undefined,
  intents: readonly VfsMutationIntent[],
  apply: () => T | Promise<T>,
): T | Promise<T> {
  return intents.length === 0 ? apply() : guardVfsMutations(guard, intents, apply);
}

/** A name where GNU prints it bare (`cat: f:`), quoted when empty (`quotef`: `cat: '':`). */
export const bareName = (name: string): string => (name === '' ? "''" : name);

/**
 * {@link resolve} for a reader: an operand ending in `/` or a final `.` asks for a directory there,
 * its final link followed (path_resolution(7): `cat f/` ENOTDIR, `cat link/` EISDIR) — kept as the
 * view's final `/.`.
 */
export function readPath(cwd: string, p: string): string {
  const at = resolve(cwd, p);
  let end = p.length;
  while (end > 0 && p[end - 1] === '/') end--;
  const name = p.slice(0, end);
  const asks = end < p.length || name === '.' || name.endsWith('/.');
  return asks && at !== '/' ? `${at}/.` : at;
}

export const enc = new TextEncoder();
export const dec = new TextDecoder();

/**
 * Drain a connected `ctx.stdin` to a single byte buffer (concatenating chunks
 * until EOF). Returns an empty buffer when no stdin is connected. Used by the
 * filter builtins (cat/grep/wc/head/tail) to read a pipe RHS or `< file`.
 */
export async function readAllStdin(ctx: { stdin?: StdinReader }): Promise<Uint8Array> {
  if (!ctx.stdin) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const chunk = await ctx.stdin.read();
    if (chunk === null) break;
    chunks.push(chunk);
    total += chunk.length;
  }
  if (chunks.length === 1) return chunks[0]!;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * An errno a path walk (`stat(2)`, `realpath(3)`) gives: reported as GNU does. Any other
 * `VfsError` (a namespace refusal with its own message) propagates, loud.
 */
export const isWalkErrno = (e: unknown): e is VfsError =>
  e instanceof VfsError && ['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES'].includes(e.code);

/** `lstat(2)` without following a final link; a failed walk is `null`. */
export function lstatOrNull(fs: Pick<FsSync, 'lstatSync'>, path: string): FsStat | null {
  try {
    return fs.lstatSync(path);
  } catch (error) {
    if (isWalkErrno(error)) return null;
    throw error;
  }
}

/** An entry at `path`, a final link not followed (lstat(2)); a failed walk is no entry. */
export const present = (fs: Pick<FsSync, 'lstatSync'>, path: string): boolean =>
  lstatOrNull(fs, path) !== null;

/** Operand-shaped target name GNU cp/mv print in diagnostics (`'l' and './l'`). */
export function displayTarget(source: string, dest: string, destIsDir: boolean): string {
  if (!destIsDir) return dest;
  let end = source.length;
  while (end > 1 && source[end - 1] === '/') end--;
  const cut = source.lastIndexOf('/', end - 1);
  const base = cut === -1 ? source.slice(0, end) : source.slice(cut + 1, end);
  return dest.endsWith('/') ? `${dest}${base}` : `${dest}/${base}`;
}

function canonicalOrNull(fs: LinkResolvingFsSync, path: string, follow: boolean): string | null {
  try {
    return fs.canonical(path, follow);
  } catch (error) {
    if (isWalkErrno(error)) return null;
    throw error;
  }
}

const parentSlice = (path: string): string => {
  const cut = path.lastIndexOf('/');
  return cut <= 0 ? '/' : path.slice(0, cut);
};

/** Run each item in order; `onError` reports item-scoped errors (rethrows all else) and continues. */
export async function runEachItem<T>(
  items: readonly T[],
  run: (item: T) => number | Promise<number>,
  onError: (error: unknown) => void,
): Promise<number> {
  let exit = 0;
  for (const item of items) {
    try {
      if ((await run(item)) !== 0) exit = 1;
    } catch (error) {
      onError(error);
      exit = 1;
    }
  }
  return exit;
}

/** Report a per-operand `VfsError` (including namespace mount-guard refusals); rethrow all else. */
export const operandVfsError =
  (cmd: string, stderr: { write(s: string): void }) =>
  (error: unknown): void => {
    if (!(error instanceof VfsError)) throw error;
    stderr.write(`${cmd}: ${error.message}\n`);
  };

/** GNU 9.4 `same_file_ok`: `'refuse'` on same entry or link→target; `'skip'` for `cp -r` link onto self with distinct parent entries; else `'distinct'`. */
export function sameEntryOutcome(
  fs: LinkResolvingFsSync,
  src: string,
  dst: string,
  srcStat: FsStat,
  dstStat: FsStat | null,
  mode: 'cp-follow' | 'cp-link' | 'mv',
): 'distinct' | 'refuse' | 'skip' {
  if (dstStat === null) return 'distinct';
  if (mode === 'cp-follow') {
    const srcReal = canonicalOrNull(fs, src, true);
    return srcReal !== null && srcReal === canonicalOrNull(fs, dst, true) ? 'refuse' : 'distinct';
  }
  const srcEntry = canonicalOrNull(fs, src, false);
  const dstEntry = canonicalOrNull(fs, dst, false);
  if (srcEntry !== null && srcEntry === dstEntry) {
    if (mode !== 'cp-link') return 'refuse';
    return canonicalOrNull(fs, parentSlice(src), false) ===
      canonicalOrNull(fs, parentSlice(dst), false)
      ? 'refuse'
      : 'skip';
  }
  if (srcStat.isSymbolicLink) {
    const srcReal = canonicalOrNull(fs, src, true);
    if (srcReal !== null && srcReal === dstEntry) return 'refuse';
  }
  return 'distinct';
}

/**
 * Map a {@link VfsError} code to the GNU `strerror` text the file builtins print
 * after the operand (`cmd: path: <text>`). Single source for every command so
 * the wording can't drift (was copy-pasted per-file before).
 */
export function strerror(e: VfsError): string {
  switch (e.code) {
    case 'ENOENT':
      return 'No such file or directory';
    case 'EISDIR':
      return 'Is a directory';
    case 'ENOTDIR':
      return 'Not a directory';
    case 'EEXIST':
      return 'File exists';
    case 'ENOTEMPTY':
      return 'Directory not empty';
    case 'EINVAL':
      return 'Invalid argument';
    case 'EACCES':
    case 'EPERM':
      return 'Permission denied';
    case 'ELOOP':
      return 'Too many levels of symbolic links';
    default:
      return e.code;
  }
}

/** Escape every RegExp metacharacter in `s` so it matches literally. */
export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
