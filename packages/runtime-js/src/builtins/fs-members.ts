/**
 * `node:fs` / `node:fs/promises` members past `fs.ts`'s, so the export list is Node v24.16.0's (Linux): each
 * real over what the VFS answers, or a named refusal (`NotImplementedError`), never `undefined`. Parity:
 * `fs/module-export-list`.
 */
import { NotImplementedError, loadBuiltin } from '@riftydev/io';
import { invalidArgType } from '../internal/node-received.ts';
import { kCustomPromisifyArgs } from '../internal/promisify-args.ts';
import { at, validatedPath } from './fs-arguments.ts';
import { cbOf, deliver } from './fs-callback.ts';
import { type CpOptions, copyPaths } from './fs-cp.ts';
import { fsError, withSyscall } from './fs-errors.ts';
import { statStrictOrNull } from './fs-fd-sync.ts';
import { ioTurn } from './fs-io-turn.ts';
import { setLinkTimes } from './fs-links.ts';
import { chmodPromise } from './fs-modes.ts';
import { followedPath, pathToString } from './fs-path.ts';
import { setTimes } from './fs-times.ts';

const MODES = 'file owners are not modelled by the rifty VFS yet (W10)';
const refuse = (name: string, why?: string) =>
  ({
    [name.slice(name.lastIndexOf('.') + 1)](..._args: unknown[]): never {
      throw new NotImplementedError(name, why);
    },
  })[name.slice(name.lastIndexOf('.') + 1)] as (...args: unknown[]) => never;
const refuseAsync = (name: string, why?: string) =>
  ({
    async [name.slice(name.lastIndexOf('.') + 1)](..._args: unknown[]): Promise<never> {
      throw new NotImplementedError(name, why);
    },
  })[name.slice(name.lastIndexOf('.') + 1)] as (...args: unknown[]) => Promise<never>;

export { chmod, chmodSync, fchmod, fchmodSync } from './fs-modes.ts';
export const chown = refuse('fs.chown', MODES);
export const chownSync = refuse('fs.chownSync', MODES);
export const fchown = refuse('fs.fchown', MODES);
export const fchownSync = refuse('fs.fchownSync', MODES);
export const lchown = refuse('fs.lchown', MODES);
export const lchownSync = refuse('fs.lchownSync', MODES);
const GLOB = 'Node 24 glob is a full minimatch engine (runtime-js/fs-glob-matchesglob-minimatch)';
export const glob = refuse('fs.glob', GLOB);
export const globSync = refuse('fs.globSync', GLOB);
export const statfs = refuse('fs.statfs', 'no host filesystem statistics in a browser realm');

// TODO(backlog: runtime-js/fs-filehandle-named-gaps)
/** Node 24's experimental `Utf8Stream` (a SonicBoom port): a named gap, constructed or called. */
export function Utf8Stream(): never {
  throw new NotImplementedError('fs.Utf8Stream');
}

/** Node's C++ check of `access`'s mode (its texts, no `code` suffix); `null`/`undefined` = `F_OK`. */
function accessMode(mode: unknown): number {
  if (mode === undefined || mode === null) return 0;
  const fail = (E: ErrorConstructor, message: string, code: string) =>
    Object.assign(new E(message), { code });
  if (typeof mode !== 'number')
    throw fail(TypeError, 'mode must be int32 or null/undefined', 'ERR_INVALID_ARG_TYPE');
  if (Number.isNaN(mode)) throw fail(RangeError, 'mode is out of range', 'ERR_OUT_OF_RANGE');
  if (mode < 0 || mode > 7)
    throw fail(RangeError, 'mode is out of range: >= 0 && <= 7', 'ERR_OUT_OF_RANGE');
  return Math.trunc(mode);
}

/** `access`'s checks at the call (path, then mode); the returned probe is the operation. */
export function accessProbe(path: unknown, mode: unknown): () => void {
  const p = validatedPath(path);
  const wanted = accessMode(mode);
  return () => {
    // Strict probe: access through a file is ENOTDIR (Node), never ENOENT. Every file is the process's
    // own: the owner's bits answer (ADR-0596).
    const st = withSyscall('access', p, () => statStrictOrNull(followedPath(p)));
    if (st === null) throw fsError('ENOENT', pathToString(p), 'access');
    if ((wanted & ~(((st.mode ?? 0) >> 6) & 7)) !== 0) throw fsError('EACCES', p, 'access');
  };
}

export function accessSync(path: unknown, mode?: unknown): void {
  accessProbe(path, mode)();
}

function setTimesLater(
  syscall: string,
  path: unknown,
  atime: unknown,
  mtime: unknown,
  cb: unknown,
) {
  const done = cbOf(cb);
  const r = at.utimes(path, atime, mtime);
  deliver(
    done,
    ioTurn(() => withSyscall(syscall, r.path, () => setTimes(followedPath(r.path), r.times))),
    true,
  );
}
export function utimes(path: unknown, atime: unknown, mtime: unknown, cb?: unknown): void {
  setTimesLater('utime', path, atime, mtime, cb);
}
export function lutimes(path: unknown, atime: unknown, mtime: unknown, cb?: unknown): void {
  const done = cbOf(cb);
  const r = at.utimes(path, atime, mtime);
  deliver(
    done,
    ioTurn(() => setLinkTimes(r.path, { atime: r.times[0], mtime: r.times[1] })),
    true,
  );
}

export function cp(src: unknown, dest: unknown, options: unknown, cb?: unknown): void {
  const [o, done] = typeof options === 'function' ? [undefined, options] : [options, cb];
  const callback = cbOf(done);
  const r = at.cp(src, dest, o);
  deliver(
    callback,
    ioTurn(() => copyPaths(r.src, r.dest, r.options as CpOptions, true)),
    true,
  );
}

/** Node's `toUnixTimestamp` (`fs._toUnixTimestamp`): a time in seconds. */
export function _toUnixTimestamp(time: unknown, name = 'time'): number {
  // biome-ignore lint/suspicious/noDoubleEquals: Node's own test, `+time == time`.
  if (typeof time === 'string' && +time == (time as unknown as number)) return +time;
  if (typeof time === 'number' && Number.isFinite(time)) return time < 0 ? Date.now() / 1000 : time;
  if (time instanceof Date) return time.getTime() / 1000;
  throw invalidArgType(`"${name}" argument`, 'an instance of Date or an Time in seconds', time);
}

export const promisesMembers = {
  chmod: chmodPromise,
  chown: refuseAsync('fs.promises.chown', MODES),
  lchown: refuseAsync('fs.promises.lchown', MODES),
  /** Linux: Node itself refuses it (no `O_SYMLINK`). */
  async lchmod(_path: unknown, _mode: unknown): Promise<never> {
    throw Object.assign(new Error('The lchmod() method is not implemented'), {
      code: 'ERR_METHOD_NOT_IMPLEMENTED',
    });
  },
  glob: refuse('fs.promises.glob', GLOB),
  statfs: refuseAsync('fs.promises.statfs', 'no host filesystem statistics in a browser realm'),
  // TODO(backlog: runtime-js/fs-filehandle-named-gaps)
  watch: refuse(
    'fs.promises.watch',
    "Node's async watch iterates its own FSEvent handle; rifty's fs.watch has no such engine",
  ),
};

let accessConstantWarned = false;
type Fs = Record<string, unknown>;

/**
 * Node's descriptors (`lib/fs.js`): `constants` read-only; `promises`, `Utf8Stream` getters; the four stream
 * class names getters with setters, each its own binding; `F_OK`…`X_OK` deprecated hidden getters (DEP0176,
 * one warning for the four).
 */
export function shapeAsNode(fs: Fs, constants: Readonly<Record<string, number>>): void {
  const hidden = { enumerable: true, configurable: true } as const;
  for (const [fn, names] of [
    [fs.read, ['bytesRead', 'buffer']],
    [fs.write, ['bytesWritten', 'buffer']],
  ] as const)
    Object.defineProperty(fn, kCustomPromisifyArgs, { value: names, enumerable: false });
  Object.defineProperty(fs, 'constants', { writable: false, configurable: false });
  const { promises, Utf8Stream: utf8Stream } = fs;
  Object.defineProperty(fs, 'promises', { ...hidden, get: () => promises });
  Object.defineProperty(fs, 'Utf8Stream', { ...hidden, get: () => utf8Stream });
  for (const name of ['ReadStream', 'WriteStream', 'FileReadStream', 'FileWriteStream']) {
    let value = fs[name];
    Object.defineProperty(fs, name, {
      ...hidden,
      get: () => value,
      set: (next: unknown) => {
        value = next;
      },
    });
  }
  for (const name of ['F_OK', 'R_OK', 'W_OK', 'X_OK']) {
    Object.defineProperty(fs, name, {
      enumerable: false,
      configurable: false,
      get() {
        if (!accessConstantWarned) {
          accessConstantWarned = true;
          const process = loadBuiltin('process') as unknown as {
            emitWarning: (...a: string[]) => void;
          };
          process.emitWarning(
            `fs.${name} is deprecated, use fs.constants.${name} instead`,
            'DeprecationWarning',
            'DEP0176',
          );
        }
        return constants[name];
      },
    });
  }
}
