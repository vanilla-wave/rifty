/**
 * The call-time half of `fs`'s async APIs: what Node v24.16.0's JS layer reads from its
 * arguments before the first binding call (`lib/fs.js`, `lib/internal/fs/promises.js`,
 * `lib/internal/fs/utils.js`), read here the same way — the same fields, through the same
 * accessors, as often — into primitives the operation runs on. Nothing of the caller's but
 * a view's data bytes reaches the operation.
 */
import { bytesToString } from '@riftydev/io';
import { invalidArgType, outOfRange } from '../internal/node-received.ts';
import { Buffer } from './buffer.ts';
import { type PathLike, pathToString } from './fs-path.ts';
import { abortErrorOf } from './fs-signal.ts';
import { utimesArgs } from './fs-times.ts';
import { isAnyArrayBuffer } from './view-bytes.ts';

type Options = Record<string, unknown>;

/** `getOptions`: a string is the encoding; an object is returned as it is, its `encoding` checked. */
export function getOptions(options: unknown, defaults: Options = {}): Options {
  if (options == null || typeof options === 'function') return defaults;
  let o: Options;
  if (typeof options === 'string') o = { ...defaults, encoding: options };
  else if (typeof options !== 'object')
    throw invalidArgType('"options" argument', 'one of type string or Object', options);
  else o = options as Options;
  if (o.encoding !== 'buffer') assertEncoding(o.encoding);
  if (o.signal !== undefined) validateAbortSignal(o.signal);
  return o;
}

const UNNAMED_SIGNAL_ASSERTION =
  "'name' must be a string\nThis is caused by either a bug in Node.js or incorrect usage of Node.js internals.\nPlease open an issue with this stack trace at https://github.com/nodejs/node/issues\n";

/** `validateAbortSignal`: an object with `aborted`. */
function validateAbortSignal(signal: unknown): void {
  if (typeof signal !== 'object' || signal === null || !('aborted' in signal))
    throw invalidArgType('"options.signal" property', 'an instance of AbortSignal', signal);
}

function assertEncoding(encoding: unknown): void {
  if (encoding && !Buffer.isEncoding(encoding as string)) {
    throw Object.assign(
      new TypeError(`The argument 'encoding' is invalid encoding. Received '${String(encoding)}'`),
      { code: 'ERR_INVALID_ARG_VALUE' },
    );
  }
}

/** `copyObject`: own and inherited enumerable keys. */
export function copyObject(source: Options): Options {
  const target: Options = {};
  for (const key in source) target[key] = source[key];
  return target;
}

/** `validateRmdirOptions`/`validateCpOptions`: an object or nothing, spread over the defaults. */
export function spreadOptions(options: unknown, defaults: Options): Options {
  if (options === undefined) return { ...defaults };
  if (typeof options !== 'object' || options === null || Array.isArray(options))
    throw invalidArgType('"options" argument', 'of type object', options);
  return { ...defaults, ...(options as Options) };
}

export function validateBoolean(value: unknown, name: string): void {
  if (typeof value !== 'boolean')
    throw invalidArgType(`"${name}" property`, 'of type boolean', value);
}

/** `getValidatedPath`: a string, a `Buffer` or a file `URL`, as the string it names. */
export function validatedPath(p: unknown, name = 'path'): string {
  // A view as its UTF-8 text.
  if (p instanceof Uint8Array) return pathToString(bytesToString(p, 'utf8'));
  if (typeof p === 'string' || isUrl(p)) return pathToString(p as PathLike);
  throw invalidArgType(`"${name}" argument`, 'of type string or an instance of Buffer or URL', p);
}

function isUrl(p: unknown): boolean {
  return typeof p === 'object' && p !== null && typeof (p as { href?: unknown }).href === 'string';
}

/** Node's `isFd`: an int32. */
export const isFd = (p: unknown): p is number => typeof p === 'number' && p === (p | 0);

/** A path or a file descriptor (`readFile`/`writeFile`/`appendFile`). */
export function pathOrFd(p: unknown): string | number {
  return isFd(p) ? p : validatedPath(p);
}

/** A field Node reads twice at the call (a check, then the use). */
export const readTwice = (o: Options, key: string): unknown => {
  void o[key];
  return o[key];
};
const readFlag = (flag: unknown): string => (flag ?? 'r') as string;

/** Each async API's call-time record; `promise` picks Node's promise form's reads. */
export const at = {
  readFile(path: unknown, options: unknown, promise: boolean) {
    const o = getOptions(options, { flag: 'r' });
    // The callback form reads `encoding` and `signal` at the call, the promise form after its open.
    const encoding = promise ? undefined : o.encoding;
    // `if (options.signal) context.signal = options.signal`.
    const signal = promise || !o.signal ? undefined : o.signal;
    const flag = promise ? o.flag || 'r' : o.flag;
    // `checkAborted` before the path's check; a caller's fd: none at the call (callback form).
    const fd = !promise && isFd(path);
    const aborted = fd ? null : abortErrorOf(o.signal);
    return {
      aborted,
      path: aborted ? '' : promise ? validatedPath(path) : pathOrFd(path),
      fd,
      promise,
      flag: readFlag(flag),
      encoding: () => (promise ? o.encoding : encoding),
      signal: () => (promise ? o.signal : signal),
    };
  },
  writeFile(path: unknown, data: unknown, options: unknown, promise: boolean, flagDefault = 'w') {
    const o = getOptions(options, {
      encoding: 'utf8',
      mode: 0o666,
      flag: flagDefault,
      flush: false,
    });
    const flag = (o.flag || flagDefault) as string;
    const flush = o.flush ?? false;
    validateBoolean(flush, 'options.flush');
    // String data is encoded at the call; a view's bytes are read when the write runs (lib/fs:
    // its memory; fs/promises: through its JS `buffer`/`byteOffset`/`byteLength`, view-bytes.ts).
    if (isAnyArrayBuffer(data))
      throw invalidArgType(
        '"data" argument',
        'of type string or an instance of Buffer, TypedArray, or DataView',
        data,
      );
    const bytes =
      typeof data === 'string'
        ? Buffer.from(data, ((o.encoding as string) || 'utf8') as 'utf8')
        : (data as Uint8Array);
    // fs/promises validates again after its data step, with no name (`validateAbortSignal(options.signal)`):
    // a non-signal there is Node's own internal assertion.
    if (promise) {
      const s = o.signal;
      if (s !== undefined && (typeof s !== 'object' || s === null || !('aborted' in s)))
        throw Object.assign(new Error(UNNAMED_SIGNAL_ASSERTION), {
          code: 'ERR_INTERNAL_ASSERTION',
        });
    }
    // `checkAborted` before the open's path check (a caller's fd: `writeAll` at the call).
    const aborted = abortErrorOf(o.signal);
    const fd = !promise && isFd(path);
    const mode = o.mode as number | undefined;
    // Read once the open settles: `options.signal` (a caller's fd: its write is already submitted),
    // and in the promise form `options.encoding`, passed to its handle write.
    const signal = () => {
      if (fd) return undefined;
      const s = o.signal;
      if (promise) void o.encoding;
      return s;
    };
    return {
      aborted,
      path: aborted ? '' : promise ? validatedPath(path) : pathOrFd(path),
      bytes,
      flag,
      mode,
      signal,
      promise,
    };
  },
  appendFile(path: unknown, data: unknown, options: unknown, promise: boolean) {
    const o = copyObject(getOptions(options, { encoding: 'utf8', mode: 0o666, flag: 'a' }));
    if (!o.flag || (!promise && isFd(path))) o.flag = 'a';
    return at.writeFile(path, data, o, promise, 'a');
  },
  readdir(path: unknown, options: unknown, promise: boolean) {
    let o = getOptions(options);
    if (promise) o = copyObject(o);
    const p = validatedPath(path);
    if (!promise && o.recursive != null) validateBoolean(o.recursive, 'options.recursive');
    const recursive = Boolean(o.recursive);
    if (recursive && !promise) o = copyObject(o);
    void o.encoding;
    const withFileTypes = Boolean(promise ? o.withFileTypes : readTwice(o, 'withFileTypes'));
    return { path: p, withFileTypes, recursive, promise };
  },
  mkdir(path: unknown, options: unknown, promise: boolean) {
    let mode: unknown = 0o777;
    let recursive: unknown = false;
    if (typeof options === 'number' || typeof options === 'string') mode = options;
    else if (promise) ({ recursive = false, mode = 0o777 } = (options ?? {}) as Options);
    else if (options) {
      const o = options as Options;
      if (o.recursive !== undefined) recursive = o.recursive;
      if (o.mode !== undefined) mode = o.mode;
    }
    validateBoolean(recursive, 'options.recursive');
    return { path: validatedPath(path), recursive: recursive as boolean, mode: mode as number };
  },
  rm(path: unknown, options: unknown) {
    const p = validatedPath(path);
    const o = spreadOptions(options, {
      retryDelay: 100,
      maxRetries: 0,
      recursive: false,
      force: false,
    });
    validateBoolean(o.recursive, 'options.recursive');
    validateBoolean(o.force, 'options.force');
    return { path: p, recursive: o.recursive as boolean, force: o.force as boolean };
  },
  rmdir(path: unknown, options: unknown, promise: boolean) {
    const p = validatedPath(path);
    // The callback form reads `recursive` first, then spreads the options; the promise form spreads.
    const first = promise ? undefined : (options as Options | undefined)?.recursive;
    const o = spreadOptions(options, { retryDelay: 100, maxRetries: 0, recursive: false });
    return { path: p, recursive: Boolean(promise ? o.recursive : first), promise };
  },
  stat(path: unknown, options: unknown, promise: boolean, lstat: boolean) {
    let o: Options = (options ?? { bigint: false, throwIfNoEntry: true }) as Options;
    if (!promise && !lstat) {
      o = typeof o !== 'object' ? {} : getOptions(o, { bigint: false });
      void o.signal;
    }
    const p = validatedPath(path);
    const bigint = promise ? o.bigint : readTwice(o, 'bigint');
    const throwIfNoEntry = lstat ? true : o.throwIfNoEntry;
    return {
      path: p,
      lstat,
      bigint: bigint as boolean,
      throwIfNoEntry: throwIfNoEntry as boolean,
      // Node's promise `stat` reads `throwIfNoEntry` again once the binding settles.
      late: () => {
        if (promise && !lstat) void o.throwIfNoEntry;
      },
    };
  },
  realpath(path: unknown, options: unknown, encodingAtCall: boolean) {
    const o = getOptions(options);
    // The promise and `.native` forms hand `encoding` to their binding at the call; the callback
    // form encodes its result after its lstat walk (`encodeRealpathResult`), reading the options then.
    const atCall = encodingAtCall ? { encoding: o.encoding } : null;
    return {
      path: validatedPath(path),
      encode: (result: string): string | Buffer => encodeRealpathResult(result, atCall ?? o),
    };
  },
  /** `readlink`/`mkdtemp`: `getOptions(options).encoding`, then the path. */
  encodingOnly(path: unknown, options: unknown, name = 'path'): string {
    void getOptions(options).encoding;
    return validatedPath(path, name);
  },
  cp(src: unknown, dest: unknown, options: unknown) {
    const o = spreadOptions(options, {
      dereference: false,
      errorOnExist: false,
      force: true,
      preserveTimestamps: false,
      recursive: false,
      verbatimSymlinks: false,
    });
    for (const k of CP_BOOLEANS) validateBoolean(o[k], `options.${k}`);
    if (o.filter !== undefined && typeof o.filter !== 'function')
      throw invalidArgType('"options.filter" property', 'of type function', o.filter);
    return { src: validatedPath(src, 'src'), dest: validatedPath(dest, 'dest'), options: o };
  },
  utimes(path: unknown, atime: unknown, mtime: unknown) {
    const p = validatedPath(path);
    return { path: p, times: utimesArgs(atime as number, mtime as number) };
  },
};

const CP_BOOLEANS = [
  'dereference',
  'errorOnExist',
  'force',
  'preserveTimestamps',
  'recursive',
  'verbatimSymlinks',
] as const;

/** Node's `encodeRealpathResult`. */
function encodeRealpathResult(result: string, options: Options): string | Buffer {
  if (!options || !options.encoding || options.encoding === 'utf8') return result;
  const asBuffer = Buffer.from(result);
  if (options.encoding === 'buffer') return asBuffer;
  return asBuffer.toString(options.encoding as 'hex');
}

/** Node's `validateInteger(value, name)`: a number, an integer, a safe one. */
export function validatedInteger(value: unknown, name: string): number {
  if (typeof value !== 'number')
    throw invalidArgType(`"${name}" argument`, 'of type number', value);
  if (!Number.isInteger(value)) throw outOfRange(name, 'an integer', value);
  if (!Number.isSafeInteger(value))
    throw outOfRange(name, `>= ${Number.MIN_SAFE_INTEGER} && <= ${Number.MAX_SAFE_INTEGER}`, value);
  return value;
}
