/**
 * The sandbox's paths on the host side: a call's path as a sandbox path, Node's error shape, and
 * where a host op lands in a store that never follows a link (ADR-0596).
 */
import type { EntryTimes, Fs, LinkView } from './codec-loader.ts';

export const WORKSPACE = '/workspace';
const DESCRIPTION: Record<string, string> = {
  ENOENT: 'no such file or directory',
  EEXIST: 'file already exists',
  EISDIR: 'illegal operation on a directory',
  ENOTDIR: 'not a directory',
  ENOTEMPTY: 'directory not empty',
  EINVAL: 'invalid argument',
  ENAMETOOLONG: 'name too long',
  ELOOP: 'too many symbolic links encountered',
};
/** The snapshot format's longest name (ADR-0567): a longer one could never be kept. */
const MAX_NAME = 16_383;

export const coded = <E extends Error>(error: E, code: string): E & { code: string } =>
  Object.assign(error, { code });

/** Node's shape for a failed fs call on `path` (a sandbox path: no host text). */
export function fsError(code: string, syscall: string, path: string): Error {
  const known = DESCRIPTION[code] === undefined ? 'EIO' : code;
  const text = DESCRIPTION[known] ?? 'i/o error';
  return Object.assign(new Error(`${known}: ${text}, ${syscall} '${path}'`), {
    code: known,
    syscall,
    path,
  });
}

/** Run a VFS call; its `VfsError` becomes Node's shape for `path`. */
export function vfs<T>(syscall: string, path: string, fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    throw fsError(typeof code === 'string' ? code : 'EIO', syscall, path);
  }
}

/** POSIX `path.resolve('/workspace', p)`; a NUL or a non-string is refused as Node does. */
export function sandboxPath(p: unknown, name = 'path'): string {
  if (typeof p !== 'string')
    throw coded(
      new TypeError(`The "${name}" argument must be of type string`),
      'ERR_INVALID_ARG_TYPE',
    );
  if (p.length === 0 || p.includes('\0'))
    throw coded(
      new TypeError(`The argument '${name}' must be a non-empty string without null bytes`),
      'ERR_INVALID_ARG_VALUE',
    );
  const parts: string[] = [];
  for (const seg of `${p.startsWith('/') ? '' : WORKSPACE}/${p}`.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return `/${parts.join('/')}`;
}

/** A sandbox path for `syscall`; a name the snapshot cannot hold is Node's `ENAMETOOLONG`. */
export function opPath(p: unknown, syscall: string): string {
  const path = sandboxPath(p);
  if (path.split('/').some((name) => name.length > MAX_NAME))
    throw fsError('ENAMETOOLONG', syscall, path);
  return path;
}

/** An entry at `path`, a link not followed; a walk to it that fails is that walk's error. */
export function present(view: LinkView, path: string): boolean {
  try {
    view.lstatSync(path);
    return true;
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return false;
    throw error;
  }
}

/**
 * Where a host write of `path` lands, every link on it followed as Node's `mkdir -p` then
 * `writeFile` would: a link-free path.
 */
export function landing(view: LinkView, path: string): string {
  const missing = firstMissingDir(view, path.slice(0, path.lastIndexOf('/')) || '/');
  if (missing === undefined) return view.canonical(path, true);
  // A dangling link where a directory would be made: Node's error (`ENOENT`, `ELOOP`).
  if (present(view, missing)) view.statSync(missing);
  const base = missing.slice(0, missing.lastIndexOf('/')) || '/';
  const real = view.canonical(base, true);
  return `${real === '/' ? '' : real}${path.slice(base === '/' ? 0 : base.length)}`;
}

/** `/`, each existing directory down to `path`, and `path` itself when it exists. */
export function existingChain(fs: Fs, path: string): string[] {
  const chain = ['/'];
  const parts = path.split('/').filter(Boolean);
  for (let n = 1; n <= parts.length; n++) {
    const p = `/${parts.slice(0, n).join('/')}`;
    if (!fs.existsSync(p)) break;
    chain.push(p);
  }
  return chain;
}

/** The four times of an entry, as the snapshot keeps them (ADR-0567). */
export function timesOf(fs: Fs, path: string): EntryTimes {
  const { mtime, atime, metadata } = fs.statSync(path);
  if (mtime === undefined || atime === undefined || metadata === undefined)
    throw new TypeError('isolate-host sandbox: the FS does not report entry times');
  return {
    mtimeMs: mtime,
    atimeMs: atime,
    ctimeMs: metadata.ctime,
    birthtimeMs: metadata.birthtime,
  };
}

/**
 * The highest directory `mkdir -p dir` would create, if any. Existence along a
 * path is monotone (present, then absent), so a binary search keeps a deep
 * path at O(depth · log depth) VFS lookups instead of O(depth²).
 */
export function firstMissingDir(fs: Fs, dir: string): string | undefined {
  const parts = dir.split('/').filter(Boolean);
  const at = (n: number): string => `/${parts.slice(0, n).join('/')}`;
  let lo = 0; // at(lo) exists ('/' always does)
  let hi = parts.length + 1; // at(hi) does not exist, or past the end
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fs.existsSync(at(mid))) lo = mid;
    else hi = mid;
  }
  return hi <= parts.length ? at(hi) : undefined;
}
