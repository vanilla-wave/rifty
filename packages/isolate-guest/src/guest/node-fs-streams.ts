/**
 * The guest realm's fs streams: Node v24.16.0's `lib/internal/fs/streams.js`, whole, in the generated
 * core (ADR-0575 §3). The guest build puts this module in place of runtime-js's hand-written
 * `fs-streams.ts` (`scripts/node-stream-core.mjs`); `defineFsStreams` fills it once, with the core.
 * Here: `lib/fs.js`'s own statements for them — one binding a class, read by `create*Stream`, written by
 * a program's `fs.ReadStream = …` (graceful-fs).
 */
import { primordials } from '@riftydev/io';
import { Buffer } from '@riftydev/runtime-js/builtins/buffer';
import { notImplemented } from './loud.ts';

/** Captured before guest code: a program that replaces `Reflect`'s members reaches none of these. */
const { ReflectApply } = primordials as unknown as { ReflectApply: typeof Reflect.apply };

/** Captured before guest code: a read's callback comes after the call, as Node's. */
const later = globalThis.queueMicrotask.bind(globalThis);

type Class = new (path: unknown, options?: unknown) => object;

export let FileReadStream: Class;
export let FileWriteStream: Class;
let ReadStream: Class;
let WriteStream: Class;

export function createReadStream(path: unknown, options: unknown): object {
  return new ReadStream(path, options);
}
export function createWriteStream(path: unknown, options: unknown): object {
  return new WriteStream(path, options);
}

type Done = (error: NodeJS.ErrnoException | null, count?: number, buffers?: unknown) => void;
type Transfer = (
  fd: number,
  data: Uint8Array,
  at: number,
  size: number,
  position: unknown,
  cb: Done,
) => void;
interface Fs {
  read: Transfer;
  write: Transfer;
  readonly fstat: (fd: number, cb: Done) => void;
}
/** Node's `internal/errors` codes of the core. */
interface Codes {
  readonly ERR_INVALID_ARG_TYPE: new (name: string, expected: string, actual: unknown) => Error;
}

/**
 * What the file reads as `require('fs')`: the program's own object, live (a member it replaced is the one
 * called, on `fs`), and the two members it lacks until `runtime-js/fs-writev-fsync`
 * (then this goes):
 * - `writev`: a batch is one write of the joined bytes, as one `pwritev` is, by the program's `fs.write`:
 *   where a program replaced the members it found, the descriptor is the replacement's;
 * - `fsync`: a memory file has nothing to flush; it knows its descriptor alone, whatever is at its path.
 */
export function fsForStreams(fs: Fs, codes: () => Codes): object {
  const { fstat } = fs;
  const own: Readonly<Record<string, unknown>> = {
    __proto__: null as never,
    writev(fd: number, buffers: readonly Uint8Array[], position: unknown, cb: Done): void {
      const views = buffers.map((b) => {
        if (!ArrayBuffer.isView(b))
          throw new (codes().ERR_INVALID_ARG_TYPE)('buffers', 'ArrayBufferView[]', buffers);
        return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
      });
      const all = Buffer.concat(views);
      fs.write(fd, all, 0, all.length, position, (error, count = 0) => cb(error, count, buffers));
    },
    fsync(fd: number, cb: Done): void {
      fstat(fd, (error) => {
        if (error?.code !== 'EBADF') return cb(null);
        const { code, errno } = error;
        const syscall = 'fsync';
        cb(
          Object.assign(new Error(`EBADF: bad file descriptor, ${syscall}`), {
            errno,
            code,
            syscall,
          }),
        );
      });
    },
  };
  // Over an object of its own (a frozen `fs`'s members bind what a get of them answers): the program's member as
  // it is at the get, the streams' call of it a call on `fs`, as Node's; one not a function as it is, for Node's check.
  return new Proxy(
    {} as Fs,
    {
      __proto__: null as never,
      get(_: object, key: string) {
        const member =
          key in own && !(key in fs) ? own[key] : (fs as unknown as Record<string, unknown>)[key];
        if (typeof member !== 'function') return member;
        return (...args: unknown[]): unknown => ReflectApply(member, fs, args);
      },
    } as ProxyHandler<Fs>,
  );
}

/**
 * Once, before guest code: `fs.read` of fd 0 is a named gap, as `readSync` and `readFile` of it are — stdin has no
 * input here and never ends (`runtime-js/process-stdin-no-input-never-ends`), and the read's callback would never
 * come. On `fs` itself, below every caller: graceful-fs's replacement, a stream's `options.fs`.
 */
export function refuseStdinRead(fs: Fs): void {
  const { read } = fs;
  const refusing = function (this: unknown, ...args: unknown[]): unknown {
    const cb = args[args.length - 1];
    if (args[0] !== 0 || typeof cb !== 'function') return ReflectApply(read, this, args);
    const error = notImplemented(
      'isolate-host.fs.read-stdin',
      'stdin has no input here and never ends',
    );
    later(() => (cb as Done)(error));
  };
  Object.defineProperty(refusing, 'name', { value: read.name });
  Object.defineProperty(refusing, 'length', { value: read.length });
  fs.read = refusing as Transfer;
}

/** Once, before guest code: `classes` is the core's `internal/fs/streams`, `fs` is `require('fs')`. */
export function defineFsStreams(fs: object, classes: Record<string, unknown>): void {
  ReadStream = FileReadStream = classes.ReadStream as Class;
  WriteStream = FileWriteStream = classes.WriteStream as Class;
  const accessors = {
    get ReadStream() {
      return ReadStream;
    },
    set ReadStream(val) {
      ReadStream = val;
    },
    get WriteStream() {
      return WriteStream;
    },
    set WriteStream(val) {
      WriteStream = val;
    },
    get FileReadStream() {
      return FileReadStream;
    },
    set FileReadStream(val) {
      FileReadStream = val;
    },
    get FileWriteStream() {
      return FileWriteStream;
    },
    set FileWriteStream(val) {
      FileWriteStream = val;
    },
  };
  Object.defineProperties(fs, Object.getOwnPropertyDescriptors(accessors));
}
