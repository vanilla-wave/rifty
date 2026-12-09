/**
 * `node:fs` members for permission bits (ADR-0596): `chmod`/`fchmod` (sync, callback, promise),
 * `promises.lchmod` (Linux: not implemented, as Node), `access` from the owner's bits — every file is
 * the process's own. Bits are carried and reported; no operation enforces them (compat ⚠️).
 * Parity: fs/chmod-family, fs/access-modes.
 */
import { invalidArgType, outOfRange } from '../internal/node-received.ts';
import { validatedPath } from './fs-arguments.ts';
import { cbOf, deliver } from './fs-callback.ts';
import { fsError, withSyscall } from './fs-errors.ts';
import { fdTable, onFdFile } from './fs-fd.ts';
import { ioTurn, rejected } from './fs-io-turn.ts';
import { resolvePath } from './fs-path.ts';
import { syncMirror } from './fs-sync-mirror.ts';
import { parseFileMode } from './process-umask.ts';

/** A promise form: the call's checks reject, the operation runs in its turn. */
function promised(parse: () => () => void): Promise<void> {
  let run: () => void;
  try {
    run = parse();
  } catch (error) {
    return rejected(error);
  }
  return ioTurn(run);
}

function chmodAt(path: unknown, mode: unknown): () => void {
  const p = validatedPath(path);
  const bits = parseFileMode(mode, 'mode');
  return () => withSyscall('chmod', p, () => syncMirror().chmodSync(resolvePath(p), bits));
}

/** Node's `validateInt32(fd, 'fd', 0)`. */
function fdOf(fd: unknown): number {
  if (typeof fd !== 'number') throw invalidArgType('"fd" argument', 'of type number', fd);
  if (!Number.isInteger(fd)) throw outOfRange('fd', 'an integer', fd);
  if (fd < 0 || fd > 2147483647) throw outOfRange('fd', '>= 0 && <= 2147483647', fd);
  return fd;
}

function fchmodAt(fd: unknown, mode: unknown): () => void {
  const n = fdOf(fd);
  const bits = parseFileMode(mode, 'mode');
  return () => {
    const record = fdTable.get(n);
    if (!record) throw fsError('EBADF', undefined, 'fchmod');
    onFdFile(record, 'fchmod', (path) => syncMirror().chmodSync(path, bits));
  };
}

export function chmodSync(path: unknown, mode: unknown): void {
  chmodAt(path, mode)();
}
export function chmod(path: unknown, mode: unknown, cb: unknown): void {
  const done = cbOf(cb);
  deliver(done, ioTurn(chmodAt(path, mode)), true);
}
export function fchmodSync(fd: unknown, mode: unknown): void {
  fchmodAt(fd, mode)();
}
export function fchmod(fd: unknown, mode: unknown, cb: unknown): void {
  const done = cbOf(cb);
  deliver(done, ioTurn(fchmodAt(fd, mode)), true);
}

/** `access`'s mode as Node 24's binding checks it. */
function accessMode(mode: unknown): number {
  if (mode === undefined || mode === null) return 0;
  if (typeof mode !== 'number')
    throw Object.assign(new TypeError('mode must be int32 or null/undefined'), {
      code: 'ERR_INVALID_ARG_TYPE',
    });
  const m = Math.trunc(mode);
  if (!(m >= 0 && m <= 7))
    throw Object.assign(new RangeError('mode is out of range: >= 0 && <= 7'), {
      code: 'ERR_OUT_OF_RANGE',
    });
  return m;
}

function accessAt(path: unknown, mode: unknown): () => void {
  const p = validatedPath(path);
  const wanted = accessMode(mode);
  return () => {
    const st = withSyscall('access', p, () => syncMirror().statSync(resolvePath(p)));
    const owner = ((st.mode ?? 0) >> 6) & 7;
    if ((wanted & ~owner) !== 0) throw fsError('EACCES', p, 'access');
  };
}

export function accessSync(path: unknown, mode?: unknown): void {
  accessAt(path, mode)();
}
export function access(path: unknown, mode: unknown, cb?: unknown): void {
  const done = cbOf(typeof mode === 'function' ? mode : cb);
  deliver(done, ioTurn(accessAt(path, typeof mode === 'function' ? undefined : mode)), true);
}

export const modePromises = {
  chmod: (path: unknown, mode: unknown) => promised(() => chmodAt(path, mode)),
  access: (path: unknown, mode?: unknown) => promised(() => accessAt(path, mode)),
  /** Node on Linux: `lchmod` is absent, its promise form rejects. */
  async lchmod(_path: unknown, _mode: unknown): Promise<void> {
    throw Object.assign(new Error('The lchmod() method is not implemented'), {
      code: 'ERR_METHOD_NOT_IMPLEMENTED',
    });
  },
};
