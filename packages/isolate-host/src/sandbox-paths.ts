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

function checked(p: unknown, name: string): string {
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
  return `${p.startsWith('/') ? '' : WORKSPACE}/${p}`;
}

/**
 * POSIX `path.resolve('/workspace', p)` (lexical: how `node <path>` takes its entry); a NUL or a
 * non-string is refused as Node does.
 */
export function sandboxPath(p: unknown, name = 'path'): string {
  const parts: string[] = [];
  for (const seg of checked(p, name).split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return `/${parts.join('/')}`;
}

/**
 * A host op's path: `at` as Node's `fs` hands it to the kernel — a `..` after a name kept for the
 * walk to take physically (after a link, ADR-0596) — and `name`, its {@link sandboxPath}, what
 * errors report. `tail`: a trailing `/` or a final `.` after a name, both asking the kernel for a
 * directory there (a link followed). A name the snapshot cannot hold is Node's `ENAMETOOLONG`.
 */
export function opPath(
  p: unknown,
  syscall: string,
): { at: string; name: string; tail: '' | '/' | '/.' } {
  const parts: string[] = [];
  const segs = checked(p, 'path').split('/');
  for (const seg of segs) {
    if (seg === '' || seg === '.' || (seg === '..' && parts.length === 0)) continue;
    parts.push(seg);
  }
  const name = sandboxPath(p);
  if (parts.some((part) => part.length > MAX_NAME)) throw fsError('ENAMETOOLONG', syscall, name);
  let end = segs.length - 1;
  while (end > 0 && segs[end] === '') end--;
  const last = segs[end];
  const tail =
    parts.length === 0 || last === '..'
      ? ''
      : last === '.'
        ? '/.'
        : end < segs.length - 1
          ? '/'
          : '';
  return { at: `/${parts.join('/')}`, name, tail };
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

const child = (dir: string, name: string): string => (dir === '/' ? `/${name}` : `${dir}/${name}`);

/**
 * Where a host write of `path` lands, as Node's `mkdir -p dirname(path)` then `writeFile` would:
 * the directories that creates, in order, and the target — all link-free (links followed, a `..`
 * taken after the directory before it, a created one included).
 */
export function landing(view: LinkView, path: string): { target: string; created: string[] } {
  const slash = path.lastIndexOf('/');
  const { dir, created } = landingDir(view, path.slice(0, slash));
  const target = child(dir, path.slice(slash + 1));
  return { target: created.includes(dir) ? target : view.canonical(target, true), created };
}

/**
 * Node's `mkdir -p path`: the directory it ends at, link-free, and those it creates, in order. A
 * dangling link or a loop where a directory is needed is the stat's error, a file there `ENOTDIR`
 * (`EEXIST` when it is the directory itself).
 */
export function landingDir(view: LinkView, path: string): { dir: string; created: string[] } {
  const names = path.split('/');
  const created: string[] = [];
  let dir = '/';
  for (let i = 0; i < names.length; i++) {
    const name = names[i] as string;
    if (name === '' || name === '.') continue;
    if (name === '..') {
      dir = dir.slice(0, dir.lastIndexOf('/')) || '/';
      continue;
    }
    const next = child(dir, name);
    if (created.includes(next) || !present(view, next)) {
      if (!created.includes(next)) created.push(next);
      dir = next;
      continue;
    }
    if (!view.statSync(next).isDirectory)
      throw Object.assign(new Error(), {
        code: names.slice(i + 1).some((n) => n !== '' && n !== '.') ? 'ENOTDIR' : 'EEXIST',
      });
    dir = view.canonical(next, true);
  }
  return { dir, created };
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
