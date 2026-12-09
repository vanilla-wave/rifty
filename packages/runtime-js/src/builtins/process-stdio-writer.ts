/**
 * `process.stdout`/`process.stderr` writers + TTY control shape for
 * `NodeProcess` (`process.ts`); split out of it by concern.
 */
import { bytesToString, deferTick, unpooledFromString } from '@riftydev/io';
import type { KernelStdioOutputWriter } from '@riftydev/kernel';
import type { Encoding } from './buffer.ts';
import { EventEmitter } from './events.ts';
import { OUTPUT_FD, type OutputFdSource } from './stdio-fd-source.ts';

// --- stdio plumbing (shared by spec + no-spec processes) ---

/** Node's stdout/stderr on a pipe or TTY write a string natively: never the pool. */
function encodeChunk(chunk: string | Uint8Array, encoding: Encoding = 'utf8'): Uint8Array {
  return typeof chunk === 'string' ? unpooledFromString(chunk, encoding) : chunk;
}

type StdioCallback = () => void;
type WriteCallback = (error?: Error | null) => void;

export interface NodeStdioWriter extends EventEmitter {
  write(
    chunk: string | Uint8Array,
    encodingOrCallback?: Encoding | WriteCallback,
    callback?: WriteCallback,
  ): boolean;
  isTTY?: boolean;
  fd: number;
  columns?: number;
  rows?: number;
  getWindowSize?(): [number, number];
  clearLine?(dir?: number, cb?: StdioCallback): boolean;
  cursorTo?(x: number, yOrCb?: number | StdioCallback, cb?: StdioCallback): boolean;
  moveCursor?(dx: number, dy: number, cb?: StdioCallback): boolean;
  clearScreenDown?(cb?: StdioCallback): boolean;
}

function writeControl(stream: NodeStdioWriter, sequence: string, cb?: StdioCallback): boolean {
  const ok = stream.write(sequence);
  if (cb) deferTick(cb);
  return ok;
}

function attachTtyControls(
  stream: NodeStdioWriter,
  size: { readonly cols: number; readonly rows: number },
): NodeStdioWriter {
  stream.columns = size.cols;
  stream.rows = size.rows;
  stream.getWindowSize = () => [stream.columns ?? 0, stream.rows ?? 0];
  stream.clearLine = (dir, cb): boolean => {
    const direction = dir ?? 0;
    const mode = direction < 0 ? 1 : direction > 0 ? 0 : 2;
    return writeControl(stream, `\x1b[${mode}K`, cb);
  };
  stream.cursorTo = (x, yOrCb, cb): boolean => {
    const y = typeof yOrCb === 'number' ? yOrCb : undefined;
    const callback = typeof yOrCb === 'function' ? yOrCb : cb;
    const sequence = y === undefined ? `\x1b[${Math.max(0, x) + 1}G` : `\x1b[${y + 1};${x + 1}H`;
    return writeControl(stream, sequence, callback);
  };
  stream.moveCursor = (dx, dy, cb): boolean => {
    let sequence = '';
    if (dx < 0) sequence += `\x1b[${-dx}D`;
    else if (dx > 0) sequence += `\x1b[${dx}C`;
    if (dy < 0) sequence += `\x1b[${-dy}A`;
    else if (dy > 0) sequence += `\x1b[${dy}B`;
    return writeControl(stream, sequence, cb);
  };
  stream.clearScreenDown = (cb): boolean => writeControl(stream, '\x1b[0J', cb);
  return stream;
}

function detachTtyControls(stream: NodeStdioWriter): NodeStdioWriter {
  Reflect.deleteProperty(stream, 'columns');
  Reflect.deleteProperty(stream, 'rows');
  Reflect.deleteProperty(stream, 'getWindowSize');
  Reflect.deleteProperty(stream, 'clearLine');
  Reflect.deleteProperty(stream, 'cursorTo');
  Reflect.deleteProperty(stream, 'moveCursor');
  Reflect.deleteProperty(stream, 'clearScreenDown');
  return stream;
}

export function applyTtyShape(
  stream: NodeStdioWriter,
  isTTY: boolean,
  size: { readonly cols: number; readonly rows: number },
): void {
  stream.isTTY = isTTY;
  if (isTTY) attachTtyControls(stream, size);
  else detachTtyControls(stream);
}

/** Spec stdout/stderr writer: postMessage bytes to the child's stdio port. */
export function makeStdioWriter(
  port: KernelStdioOutputWriter,
  fd: number,
  isTTY: boolean,
  size: { readonly cols: number; readonly rows: number },
  defer: (callback: () => void) => void,
): NodeStdioWriter {
  let closed = false;
  const badFd = () => Object.assign(new Error('bad file descriptor'), { code: 'EBADF' });
  const descriptor: OutputFdSource = {
    get closed() {
      return closed;
    },
    write(bytes) {
      if (closed) throw badFd();
      port.write(new Uint8Array(bytes));
    },
    close() {
      if (closed) throw badFd();
      closed = true;
    },
  };
  const stream = Object.assign(new EventEmitter(), {
    isTTY,
    fd,
    write(
      chunk: string | Uint8Array,
      encodingOrCallback?: Encoding | WriteCallback,
      callback?: WriteCallback,
    ) {
      const cb = typeof encodingOrCallback === 'function' ? encodingOrCallback : callback;
      const bytes = encodeChunk(
        chunk,
        typeof encodingOrCallback === 'string' ? encodingOrCallback : undefined,
      );
      // A passed-in view may share storage with its caller; the semantic writer
      // owns transport, while this adapter preserves Node's non-detaching write.
      try {
        descriptor.write(bytes);
      } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error));
        defer(() => {
          cb?.(failure);
          stream.emit('error', failure);
        });
        return false;
      }
      if (cb) defer(() => cb(null));
      return true;
    },
  }) as NodeStdioWriter;
  Object.defineProperty(stream, OUTPUT_FD, { value: descriptor });
  return isTTY ? attachTtyControls(stream, size) : stream;
}

type DefaultOutputSink = (fd: 1 | 2, bytes: Uint8Array) => void;
let defaultOutputSink: DefaultOutputSink | null = null;

/**
 * Byte sink for the no-spec process's fd 1/2. Unset: the REPL console fallback
 * (one console line per write). An embedding host without a kernel spec (the
 * isolate host, ADR-0557; a no-COI project command) routes the exact bytes
 * instead. Returns the sink it replaces.
 */
export function setDefaultProcessOutputSink(
  sink: DefaultOutputSink | null,
): DefaultOutputSink | null {
  const previous = defaultOutputSink;
  defaultOutputSink = sink;
  return previous;
}

/** The no-spec process's stdout/stderr writer, resolving its sink per write. */
export function makeDefaultStdioWriter(
  fd: 1 | 2,
  defer: (callback: () => void) => void,
): NodeStdioWriter {
  const consoleWrite = (bytes: Uint8Array): void => {
    const text = bytesToString(bytes, 'utf8');
    if (fd === 1) console.log(text);
    else console.error(text);
  };
  return makeStdioWriter(
    { write: (bytes) => (defaultOutputSink ? defaultOutputSink(fd, bytes) : consoleWrite(bytes)) },
    fd,
    false,
    { cols: 80, rows: 24 },
    defer,
  );
}
