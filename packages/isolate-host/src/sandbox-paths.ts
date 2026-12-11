/**
 * The sandbox's paths on the host side: a call's path as a sandbox path, Node's error shape, and
 * where a host op lands in a store that never follows a link (ADR-0596).
 */
import type { AskedPath, Codec, EntryTimes, Fs, LinkView } from './codec-loader.ts';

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
 * A host op's path: what it asks for (vfs `askedPath`, read as Node's `fs` hands the string to the
 * kernel — a `..` after a name walked physically, a trailing `/` or final `.` a directory) and
 * `name`, its {@link sandboxPath}, what errors report. A name the snapshot cannot hold is Node's
 * `ENAMETOOLONG`.
 */
export function opPath(
  codec: Pick<Codec, 'askedPath'>,
  p: unknown,
  syscall: string,
): { asked: AskedPath; name: string } {
  const anchored = checked(p, 'path');
  const name = sandboxPath(p);
  if (anchored.split('/').some((part) => part.length > MAX_NAME))
    throw fsError('ENAMETOOLONG', syscall, name);
  return { asked: codec.askedPath(anchored, WORKSPACE), name };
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
