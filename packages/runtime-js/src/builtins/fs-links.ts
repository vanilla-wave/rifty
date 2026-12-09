/**
 * `node:fs` members for symbolic links (ADR-0596): `lstat`, `readlink`, `symlink`, `realpath` (Node's
 * JS walk and `.native`), `lutimes`. The VFS view behind `syncMirror()` follows links; these read
 * them. Parity: fs/symlink-*, fs/realpath-links.
 */
import { NotImplementedError } from '@riftydev/io';
import { normalizePath } from '@riftydev/vfs';
import { invalidArgValue } from '../internal/node-received.ts';
import { Buffer } from './buffer.ts';
import { getOptions, validatedPath } from './fs-arguments.ts';
import { cbOf, deliver } from './fs-callback.ts';
import { fsError, withSyscall } from './fs-errors.ts';
import { ioTurn, rejected } from './fs-io-turn.ts';
import { type PathLike, pathToString, resolvePath } from './fs-path.ts';
import { type StatOptions, Stats } from './fs-stats.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { getProcessCwd } from './process.ts';

type Encoded = string | Buffer;

/** The result in `options.encoding` (`'buffer'`: a Buffer), as Node encodes `readlink`/`realpath`. */
export function encodedAs(result: string, options: unknown): Encoded {
  const encoding = getOptions(options).encoding as string | undefined;
  if (!encoding || encoding === 'utf8') return result;
  const bytes = Buffer.from(result);
  return encoding === 'buffer' ? bytes : bytes.toString(encoding as 'hex');
}

/** `lstat`: the link itself; a trailing `/` makes the kernel follow it. */
export function lstatImpl(
  p: string,
  options: (StatOptions & { throwIfNoEntry?: boolean }) | undefined,
  feature: string,
): Stats | undefined {
  const np = resolvePath(p);
  try {
    const vs = withSyscall('lstat', p, () =>
      pathToString(p).endsWith('/') ? syncMirror().statSync(np) : syncMirror().lstatSync(np),
    );
    if (options?.bigint === true) throw new NotImplementedError(feature);
    return new Stats(vs);
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (options?.throwIfNoEntry === false && (code === 'ENOENT' || code === 'ENOTDIR'))
      return undefined;
    throw err;
  }
}

export function lstatSync(p: string, options?: StatOptions & { throwIfNoEntry?: boolean }) {
  return lstatImpl(validatedPath(p), options, 'fs.lstatSync.bigint') as Stats;
}

export function readlinkSync(p: PathLike, options?: unknown): Encoded {
  const path = validatedPath(p);
  const np = resolvePath(path);
  return encodedAs(
    withSyscall('readlink', path, () => syncMirror().readlinkSync(np)),
    options,
  );
}

const LINK_TYPES = ['dir', 'file', 'junction', null, undefined];

/** Node's call-time checks: `type`, then the target, then the path. */
function symlinkArgs(target: unknown, path: unknown, type: unknown): [string, string] {
  if (!LINK_TYPES.includes(type as string))
    throw invalidArgValue(
      'type',
      type,
      "must be one of: 'dir', 'file', 'junction', null, undefined",
    );
  return [validatedPath(target, 'target'), validatedPath(path)];
}

/** The link `path` naming `target` as written (`type` is Windows-only). */
function makeLink(target: string, path: string): void {
  withSyscall(
    'symlink',
    target,
    () => {
      // Linux refuses an empty target (`symlink(2)`: ENOENT).
      if (target === '') throw fsError('ENOENT', target, 'symlink', path);
      syncMirror().symlinkSync(target, resolvePath(path));
    },
    path,
  );
}

export function symlinkSync(target: PathLike, path: PathLike, type?: string | null): void {
  makeLink(...symlinkArgs(target, path, type));
}

export function symlink(target: unknown, path: unknown, type: unknown, cb?: unknown): void {
  const done = cbOf(typeof type === 'function' ? type : cb);
  const [t, p] = symlinkArgs(target, path, typeof type === 'function' ? undefined : type);
  deliver(
    done,
    ioTurn(() => makeLink(t, p)),
    true,
  );
}

export function promiseSymlink(target: unknown, path: unknown, type?: unknown): Promise<void> {
  let args: [string, string];
  try {
    args = symlinkArgs(target, path, type);
  } catch (error) {
    return rejected(error);
  }
  return ioTurn(() => makeLink(...args));
}

/**
 * Node's JS `realpathSync`: `path.resolve` first (lexical), then each part `lstat`ed; a link is
 * `stat`ed (ENOENT/ELOOP there) and read, its target resolved against the part before it.
 */
export function realpathJs(p: string): string {
  const absolute = p.startsWith('/') ? p : `${getProcessCwd()}/${p}`;
  let path = normalizePath(absolute);
  let pos = 1;
  let current = '/';
  while (pos < path.length) {
    const next = path.indexOf('/', pos);
    const previous = current;
    const end = next === -1 ? path.length : next;
    const base = previous + path.slice(pos, end);
    current = `${base}/`;
    pos = end + 1;
    const stats = withSyscall('lstat', base, () => syncMirror().lstatSync(base));
    if (!stats.isSymbolicLink) continue;
    withSyscall('stat', base, () => syncMirror().statSync(base));
    const target = withSyscall('readlink', base, () => syncMirror().readlinkSync(base));
    const resolved = target.startsWith('/') ? target : `${previous}${target}`;
    path = normalizePath(pos >= path.length ? resolved : `${resolved}/${path.slice(pos)}`);
    pos = 1;
    current = '/';
  }
  return path;
}

/** `realpath.native` (`realpath(3)`): the physical walk; errors name the path as passed. */
export function realpathNative(p: string): string {
  return withSyscall('realpath', p, () => {
    const resolved = syncMirror().realpathSync(resolvePath(p));
    if (p.endsWith('/') && !syncMirror().statSync(resolved).isDirectory)
      throw fsError('ENOTDIR', p, 'realpath');
    return resolved;
  });
}

function realpathSyncJs(p: PathLike, options?: unknown): Encoded {
  return encodedAs(realpathJs(validatedPath(p)), options);
}

export const realpathSync: typeof realpathSyncJs & { native: typeof realpathSyncJs } =
  Object.assign(realpathSyncJs, {
    native: (p: PathLike, options?: unknown): Encoded =>
      encodedAs(realpathNative(validatedPath(p)), options),
  });

/** `lutimes`: the link's own times; a non-link's are its own too. */
export function setLinkTimes(p: string, times: { atime: number; mtime: number }): void {
  withSyscall('lutime', p, () =>
    syncMirror().lutimesSync(resolvePath(p), times.atime, times.mtime),
  );
}
