/**
 * `process.stdout`/`process.stderr` in the guest: Node v24.16.0's for piped stdio, the host the reader
 * (`lib/internal/bootstrap/switches/is_main_thread.js`: `createWritableStdioStream`, case `PIPE`, and
 * `getStdout`/`getStderr`) — a `net.Socket` (this realm's class, a ceiling to construct) over the core's
 * Duplex, writing through the fd's descriptor, as libuv's pipe does:
 * - a write completes in the call (libuv's try-write; the host takes every byte), so the core calls back
 *   on the next tick, as Node's does;
 * - `end()` shuts the write side down (`uv_shutdown`): the stream's writes fail `EPIPE` at once, the
 *   descriptor's (`fs.writeSync(1)`) once the shutdown completes, in an I/O completion turn, which is
 *   when `'finish'` follows; a second shutdown completes in the call (`UV_ENOTCONN`);
 * - `destroy()` never closes the fd (Node's `dummyDestroy`).
 * Members of Node's `Socket.prototype` (`_handle`, `setNoDelay`, `bytesWritten`, …) the guest's `net.Socket`
 * lacks: `backlog/runtime-js/isolate-stdio-socket-members`.
 * The sink reads only values captured at load, as Node's native write reads no guest-replaceable intrinsic
 * (`tools/checks/primordials-only.mjs`): a guest's `Buffer.from = …` never fails a write.
 */
import { primordials } from '@riftydev/io';
import { Buffer } from '@riftydev/runtime-js/builtins/buffer';

const {
  Error: ErrorCtor,
  ObjectAssign,
  ObjectDefineProperty,
  ReflectApply,
  ReflectConstruct,
  TypedArrayPrototypeGetLength,
  TypedArrayPrototypeSet,
  Uint8Array: Uint8ArrayCtor,
} = primordials as unknown as {
  Error: ErrorConstructor;
  ObjectAssign: typeof Object.assign;
  ObjectDefineProperty: typeof Object.defineProperty;
  ReflectApply: typeof Reflect.apply;
  ReflectConstruct: typeof Reflect.construct;
  TypedArrayPrototypeGetLength: (view: Uint8Array) => number;
  TypedArrayPrototypeSet: (view: Uint8Array, source: Uint8Array, offset: number) => void;
  Uint8Array: Uint8ArrayConstructor;
};
/** Captured before guest code. */
const bufferFrom = Buffer.from;

/** `runtime-js` `stdio-fd-source.ts`, registered across bundles. */
const PROCESS_FDS: unique symbol = Symbol.for('rifty.runtime-js.process-fds.v1') as never;
interface Output {
  readonly isFile?: boolean;
  readonly closed: boolean;
  write(bytes: Uint8Array): void;
  close(): void;
}
type Done = (error?: Error | null) => void;
interface Chunk {
  readonly chunk: string | Uint8Array;
  readonly encoding: string;
}
type Class = new (options: object) => Stream;
interface Stream {
  _writableState: { emitClose: boolean };
  _undestroy(): void;
  emit(name: string): boolean;
  destroy(): unknown;
  [key: string]: unknown;
}

const ERRNO = { EBADF: -9, EPIPE: -32 } as const;
/** Node's `ErrnoException` of a stream write (`write EPIPE`). */
const writeError = (code: keyof typeof ERRNO): Error =>
  ObjectAssign(new ErrorCtor(`write ${code}`), { errno: ERRNO[code], code, syscall: 'write' });
/** Node's `UVException` of `fs.writeSync` on a shut-down pipe. */
const fsBrokenPipe = (): Error =>
  ObjectAssign(new ErrorCtor('EPIPE: broken pipe, write'), {
    errno: ERRNO.EPIPE,
    syscall: 'write',
    code: 'EPIPE',
  });

const bytesOf = (chunk: string | Uint8Array, encoding: string): Uint8Array =>
  typeof chunk === 'string'
    ? (ReflectApply(bufferFrom, Buffer, [chunk, encoding]) as Uint8Array)
    : chunk;
/** `writev`'s chunks as one write, as libuv's `uv_write` of several buffers. */
function joined(chunks: readonly Chunk[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let length = 0;
  for (let i = 0; i < chunks.length; i++) {
    const { chunk, encoding } = chunks[i] as Chunk;
    parts[i] = bytesOf(chunk, encoding);
    length += TypedArrayPrototypeGetLength(parts[i] as Uint8Array);
  }
  const out = new Uint8ArrayCtor(length);
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    TypedArrayPrototypeSet(out, parts[i] as Uint8Array, offset);
    offset += TypedArrayPrototypeGetLength(parts[i] as Uint8Array);
  }
  return out;
}

/** Once, before guest code, after the core: `completion` queues an I/O completion turn. */
export function installStdioStreams(
  process: object,
  {
    Duplex,
    Socket,
    completion,
  }: { Duplex: unknown; Socket: unknown; completion(run: () => void): unknown },
): void {
  const proc = process as Record<string | symbol, unknown> & { nextTick(fn: () => void): void };
  const sources = proc[PROCESS_FDS] as Record<'stdout' | 'stderr', Output>;
  const install = (name: 'stdout' | 'stderr', fd: 1 | 2): Output => {
    const source = sources[name];
    /** `uv_shutdown` called: the handle is no longer writable. */
    let shutting = false;
    /** The shutdown done: the fd is not either. */
    let shut = false;
    const write = (bytes: Uint8Array, cb: Done): void => {
      if (source.closed) cb(writeError('EBADF'));
      else if (shutting) cb(writeError('EPIPE'));
      else {
        source.write(bytes);
        cb();
      }
    };
    const stream = ReflectConstruct(
      Duplex as Class,
      [
        {
          readable: false,
          decodeStrings: false,
          emitClose: false,
          autoDestroy: true,
          allowHalfOpen: false,
          write(chunk: string | Uint8Array, encoding: string, cb: Done) {
            write(bytesOf(chunk, encoding), cb);
          },
          writev(chunks: readonly Chunk[], cb: Done) {
            write(joined(chunks), cb);
          },
          final(cb: Done) {
            if (shutting) {
              cb();
              return;
            }
            shutting = true;
            completion(() => {
              shut = true;
              cb();
            });
          },
        },
      ],
      Socket as Class,
    );
    stream._type = 'pipe';
    stream.fd = fd;
    stream._isStdio = true;
    stream.destroySoon = stream.destroy;
    // Node's: the fd is never closed; 'close' is still emitted, which `finished` and `pipeline` wait for.
    stream._destroy = function dummyDestroy(this: Stream, err: Error | null, cb: Done) {
      cb(err);
      this._undestroy();
      if (!this._writableState.emitClose) proc.nextTick(() => this.emit('close'));
    };
    proc[name] = stream;
    return {
      isFile: source.isFile,
      get closed() {
        return source.closed;
      },
      write(bytes) {
        if (shut && !source.closed) throw fsBrokenPipe();
        source.write(bytes);
      },
      close: () => source.close(),
    };
  };
  ObjectDefineProperty(proc, PROCESS_FDS, {
    value: { __proto__: sources, stdout: install('stdout', 1), stderr: install('stderr', 2) },
    configurable: true,
  });
}
