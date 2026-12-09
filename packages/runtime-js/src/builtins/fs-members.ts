/**
 * `node:fs` / `node:fs/promises` members past `fs.ts`'s, so the export list is Node v24.16.0's (Linux): each
 * real over what the VFS answers, or a named refusal (`NotImplementedError`), never `undefined`. Parity:
 * `fs/module-export-list`.
 */
import { NotImplementedError, loadBuiltin } from '@riftydev/io';
import { invalidArgType } from '../internal/node-received.ts';
import { kCustomPromisifyArgs } from '../internal/promisify-args.ts';
import { at, getOptions, validatedPath } from './fs-arguments.ts';
import { cbOf, deliver } from './fs-callback.ts';
import { type CpOptions, copyPaths } from './fs-cp.ts';
import { fsError, withSyscall } from './fs-errors.ts';
import { ioTurn } from './fs-io-turn.ts';
import { pathToString, resolvePath } from './fs-path.ts';
import { setTimes } from './fs-times.ts';
import {
  existsSync,
  mkdtempSync,
  promises,
  read,
  rmSync,
  rmdirSync,
  statStrictOrNull,
  write,
} from './fs.ts';

const MODES = 'file modes and owners are not modelled by the rifty VFS yet (W10)';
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

export const chmod = refuse('fs.chmod', MODES);
export const chmodSync = refuse('fs.chmodSync', MODES);
export const fchmod = refuse('fs.fchmod', MODES);
export const fchmodSync = refuse('fs.fchmodSync', MODES);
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
function accessMode(mode: unknown): void {
  if (mode === undefined || mode === null) return;
  const fail = (E: ErrorConstructor, message: string, code: string) =>
    Object.assign(new E(message), { code });
  if (typeof mode !== 'number')
    throw fail(TypeError, 'mode must be int32 or null/undefined', 'ERR_INVALID_ARG_TYPE');
  if (Number.isNaN(mode)) throw fail(RangeError, 'mode is out of range', 'ERR_OUT_OF_RANGE');
  if (mode < 0 || mode > 7)
    throw fail(RangeError, 'mode is out of range: >= 0 && <= 7', 'ERR_OUT_OF_RANGE');
}

/** `access`'s checks at the call (path, then mode); the returned probe is the operation. */
export function accessProbe(path: unknown, mode: unknown): () => void {
  const p = validatedPath(path);
  accessMode(mode);
  return () => {
    // Strict probe: access through a file is ENOTDIR (Node), never ENOENT; mode bits: W10.
    const st = withSyscall('access', p, () => statStrictOrNull(resolvePath(p)));
    if (st === null) throw fsError('ENOENT', pathToString(p), 'access');
  };
}

export function accessSync(path: unknown, mode?: unknown): void {
  accessProbe(path, mode)();
}

/** `fs.exists(path, cb)`: `cb(boolean)`; a path Node's `access` refuses is `false` at the call. */
export function exists(path: unknown, cb: unknown): void {
  const done = cbOf(cb) as unknown as (found: boolean) => void;
  let p: string;
  try {
    p = validatedPath(path);
  } catch {
    done(false);
    return;
  }
  ioTurn(() => existsSync(p)).then(done, () => done(false));
}
Object.defineProperty(exists, Symbol.for('nodejs.util.promisify.custom'), {
  value: function exists(path: unknown): Promise<boolean> {
    const fs = loadBuiltin('fs') as unknown as { exists: (p: unknown, cb: unknown) => void };
    return new Promise((resolve) => fs.exists(path, resolve));
  },
});

export function rmdir(path: unknown, options: unknown, cb?: unknown): void {
  const [o, done] = typeof options === 'function' ? [undefined, options] : [options, cb];
  const callback = cbOf(done);
  const r = at.rmdir(path, o, false);
  deliver(
    callback,
    ioTurn(() => rmdirSync(r.path, r)),
    true,
  );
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
    ioTurn(() => withSyscall(syscall, r.path, () => setTimes(resolvePath(r.path), r.times))),
    true,
  );
}
export function utimes(path: unknown, atime: unknown, mtime: unknown, cb?: unknown): void {
  setTimesLater('utime', path, atime, mtime, cb);
}
export function lutimes(path: unknown, atime: unknown, mtime: unknown, cb?: unknown): void {
  setTimesLater('lutime', path, atime, mtime, cb);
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

/** `fs.mkdtempDisposableSync`: the directory, and its removal as `Symbol.dispose`. */
export function mkdtempDisposableSync(prefix: unknown, options?: unknown) {
  const path = mkdtempSync(prefix as string, getOptions(options) as never);
  const full = resolvePath(path);
  const remove = () => rmSync(full, { recursive: true, force: true });
  return { __proto__: null, path, remove, [Symbol.dispose]: remove };
}
export async function mkdtempDisposable(prefix: unknown, options?: unknown) {
  const path = (await promises.mkdtemp(prefix, options)) as string;
  const full = resolvePath(path);
  const remove = async () => {
    await promises.rm(full, { recursive: true, force: true });
  };
  return {
    __proto__: null,
    path,
    remove,
    async [Symbol.asyncDispose]() {
      await remove();
    },
  };
}

export const promisesMembers = {
  chmod: refuseAsync('fs.promises.chmod', MODES),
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
  mkdtempDisposable,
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
    [read, ['bytesRead', 'buffer']],
    [write, ['bytesWritten', 'buffer']],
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
