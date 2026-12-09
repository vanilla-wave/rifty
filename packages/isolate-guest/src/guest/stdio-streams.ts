/**
 * `process.stdout`/`process.stderr` in the guest: Node v24.16.0's for piped stdio, the host the reader
 * (`lib/internal/bootstrap/switches/is_main_thread.js`: `createWritableStdioStream`, case `PIPE`, and
 * `getStdout`/`getStderr`) — a `net.Socket` (this realm's class, a ceiling to construct) over the core's
 * Duplex, writing to the host as libuv's pipe does:
 * - a write completes in the call (libuv's try-write; the host takes every byte), so the core calls back
 *   on the next tick, as Node's does;
 * - `end()` shuts the write side down (`uv_shutdown`): the stream's writes fail `EPIPE` at once, the
 *   descriptor's (`fs.writeSync(1)`) once the shutdown completes, in an I/O completion turn, which is
 *   when `'finish'` follows; a second shutdown completes in the call (`UV_ENOTCONN`);
 * - `destroy()` never closes the fd (Node's `dummyDestroy`).
 * Members of Node's `Socket.prototype` (`_handle`, `setNoDelay`, `bytesWritten`, …) the guest's `net.Socket`
 * lacks: `backlog/runtime-js/isolate-stdio-socket-members`.
 * The sink — from the core's `_write` to the host — runs only code `tools/checks/primordials-only.mjs` checks (this
 * file and what it imports, `primordials-only.test.ts`), as Node's native write reads nothing a guest replaces:
 * Node's native encodings here (`text-codec.ts`), its others through the live `Buffer.from`, as Node's
 * `handleWriteReq`. Out of the import graph it calls only the process's exit state (`terminal`, a private field)
 * and the host.
 */
import { primordials } from '@riftydev/io';
import { bridge } from './host-bridge.ts';
import { encodeLatin1, encodeUtf8, encodeUtf16le } from './text-codec.ts';

const {
  Error: ErrorCtor,
  ObjectAssign,
  ObjectDefineProperty,
  ReflectConstruct,
  StringPrototypeToLowerCase,
  TypedArrayPrototypeGetLength,
  TypedArrayPrototypeSet,
  Uint8Array: Uint8ArrayCtor,
} = primordials as unknown as {
  Error: ErrorConstructor;
  ObjectAssign: typeof Object.assign;
  ObjectDefineProperty: typeof Object.defineProperty;
  ReflectConstruct: typeof Reflect.construct;
  StringPrototypeToLowerCase: (self: string) => string;
  TypedArrayPrototypeGetLength: (view: Uint8Array) => number;
  TypedArrayPrototypeSet: (view: Uint8Array, source: Uint8Array, offset: number) => void;
  Uint8Array: Uint8ArrayConstructor;
};

/** `runtime-js` `stdio-fd-source.ts`, registered across bundles. */
const PROCESS_FDS: unique symbol = Symbol.for('rifty.runtime-js.process-fds.v1') as never;
/** `runtime-js` `process-lifecycle-events.ts`: the process's exit state, a non-configurable own slot. */
const LIFECYCLE: unique symbol = Symbol.for('rifty.runtime-js.process-lifecycle.v1') as never;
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
/** The guest's `Buffer`: Node's `handleWriteReq` reads its `from` at each non-native write. */
interface LiveBuffer {
  from(text: string, encoding: string): Uint8Array;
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

/**
 * A chunk's bytes as Node's stream write takes them: its native encodings (`handleWriteReq`'s cases, exact
 * spellings), the rest through the live `Buffer.from`. A view is copied: the host must not see the guest's later
 * changes.
 */
function bytesOf(chunk: string | Uint8Array, encoding: string, buffer: LiveBuffer): Uint8Array {
  if (typeof chunk !== 'string') return new Uint8ArrayCtor(chunk);
  switch (encoding) {
    case 'utf8':
    case 'utf-8':
      return encodeUtf8(chunk);
    case 'latin1':
    case 'binary':
    case 'ascii':
      return encodeLatin1(chunk);
    case 'ucs2':
    case 'ucs-2':
    case 'utf16le':
    case 'utf-16le':
      return encodeUtf16le(chunk);
    default:
      // Exactly its bytes: a small `Buffer.from` is a view of the pool slab (backlog
      // runtime-js/post-guest-paths-use-replaceable-intrinsics: it spends the pool, Node's write does not).
      return new Uint8ArrayCtor(buffer.from(chunk, encoding));
  }
}

/**
 * `writev`'s chunks as one write, as libuv's `uv_write` of several buffers. Node's `writev` parses each encoding
 * in any case (C++ `ParseEncoding`) and encodes every one natively: here the native ones in any case, `hex`/`base64`
 * through the live `Buffer.from` (`backlog/runtime-js/post-guest-paths-use-replaceable-intrinsics`).
 */
function joined(chunks: readonly Chunk[], buffer: LiveBuffer): Uint8Array {
  // Null prototype: an index store meets no setter the guest put on `Array.prototype`.
  const parts: Record<number, Uint8Array> = { __proto__: null } as never;
  let length = 0;
  for (let i = 0; i < chunks.length; i++) {
    const { chunk, encoding } = chunks[i] as Chunk;
    parts[i] = bytesOf(chunk, StringPrototypeToLowerCase(encoding), buffer);
    length += TypedArrayPrototypeGetLength(parts[i] as Uint8Array);
  }
  const out = new Uint8ArrayCtor(length);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    TypedArrayPrototypeSet(out, parts[i] as Uint8Array, offset);
    offset += TypedArrayPrototypeGetLength(parts[i] as Uint8Array);
  }
  return out;
}

/** The process's fd 1/2 bytes to the host; Node writes nothing after `exit()` (`readNodeProcessTerminal`). */
export function writeToHost(process: object, fd: 1 | 2, bytes: Uint8Array): void {
  const exit = (process as { readonly [LIFECYCLE]?: { readonly terminal: unknown } })[LIFECYCLE];
  if (exit === undefined || exit.terminal === null) bridge.write(fd, bytes);
}

/** Once, before guest code, after the core: `completion` queues an I/O completion turn. */
export function installStdioStreams(
  process: object,
  {
    Duplex,
    Socket,
    completion,
    Buffer,
  }: {
    Duplex: unknown;
    Socket: unknown;
    completion(run: () => void): unknown;
    Buffer: LiveBuffer;
  },
): void {
  const proc = process as Record<string | symbol, unknown> & { nextTick(fn: () => void): void };
  const sources = proc[PROCESS_FDS] as Record<'stdout' | 'stderr', Output>;
  const install = (name: 'stdout' | 'stderr', fd: 1 | 2): Output => {
    const source = sources[name];
    /** The fd closed (`fs.closeSync`, through the descriptor below). */
    let closed = source.closed;
    /** `uv_shutdown` called: the handle is no longer writable. */
    let shutting = false;
    /** The shutdown done: the fd is not either. */
    let shut = false;
    const write = (bytes: Uint8Array, cb: Done): void => {
      if (closed) cb(writeError('EBADF'));
      else if (shutting) cb(writeError('EPIPE'));
      else {
        writeToHost(proc, fd, bytes);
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
            write(bytesOf(chunk, encoding, Buffer), cb);
          },
          writev(chunks: readonly Chunk[], cb: Done) {
            write(joined(chunks, Buffer), cb);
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
        return closed;
      },
      write(bytes) {
        if (shut && !closed) throw fsBrokenPipe();
        source.write(bytes);
      },
      close() {
        source.close();
        closed = true;
      },
    };
  };
  ObjectDefineProperty(proc, PROCESS_FDS, {
    value: { __proto__: sources, stdout: install('stdout', 1), stderr: install('stderr', 2) },
    configurable: true,
  });
}
