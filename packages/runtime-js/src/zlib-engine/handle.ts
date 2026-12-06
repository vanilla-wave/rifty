import {
  type CompressionError,
  DETACHED_ERROR,
  FLUSHES,
  NONE,
  UNZIP,
  ZlibContext,
  check,
  guarded,
  i32,
  isError,
  isNullData,
  nodeBytes,
  u32,
  windowOf,
} from './context';
/**
 * Port of Node.js v24.16.0 src/node_zlib.cc — Copyright Node.js contributors, MIT
 * (generated/LICENSE). ZlibContext + CompressionStream/ZlibStream as Node's `binding.Zlib` handle
 * (`init`/`write`/`writeSync`/`params`/`reset`/`close`, the `_writeState` array, `onerror`) and
 * `binding.crc32`, over zlib.wasm (ADR-0573). The handle owns its z_stream in wasm memory; a write
 * copies its input in and its output out (C points into the JS buffers instead). Node's `CHECK`s
 * and `UNREACHABLE`s abort the process; here they throw.
 */
import type { ZlibEngine } from './engine';

/** Captured at load: a guest's later `globalThis.FinalizationRegistry = …` does not reach a handle. */
const FinalizationRegistryCtor = FinalizationRegistry;

/** Queues `run` in a later turn of the host's loop. */
export type ScheduleWork = (run: () => void) => void;

export interface ZlibBinding {
  /** Node's `binding.Zlib`: `new Zlib(mode)`, then lib/zlib.js drives it. */
  Zlib: new (
    mode: number,
  ) => ZlibHandle;
  crc32(data: ArrayBufferView | string, value: number): number;
}

export interface ZlibHandle {
  onerror?: (message: string, errno: number, code: string) => void;
  init(
    windowBits: number,
    level: number,
    memLevel: number,
    strategy: number,
    writeResult: Uint32Array,
    writeCallback: () => void,
    dictionary: unknown,
  ): void;
  write(...args: WriteArgs): void;
  writeSync(...args: WriteArgs): void;
  params(level: number, strategy: number): void;
  reset(): void;
  close(): void;
}

type WriteArgs = [
  flush: number,
  input: ArrayBufferView | null,
  inOff: number,
  inLen: number,
  out: ArrayBufferView,
  outOff: number,
  outLen: number,
];

/**
 * Node's zlib binding over the engine `loadEngine()` makes (`new ZlibEngine(zlibWasmBytes())`) on the
 * first operation that needs it (a write, `params`, `reset`, `crc32`) — a load failure throws
 * `ZlibEngineError` there, every time.
 */
export function createZlibBinding(
  loadEngine: () => ZlibEngine,
  schedule: ScheduleWork,
  complete: ScheduleWork,
): ZlibBinding {
  let engine: ZlibEngine | null = null;
  let failure: unknown = null;
  const getEngine = (): ZlibEngine => {
    if (failure !== null) throw failure;
    if (engine === null) {
      try {
        engine = loadEngine();
      } catch (e) {
        failure = e;
        throw e;
      }
    }
    return engine;
  };

  /**
   * Node's `MakeWeak`: a handle dropped without `close()` frees its zlib state when it is collected.
   * A handle in a write is held by that write's callback, so it is never collected mid-operation.
   */
  const dropped = new FinalizationRegistryCtor<ZlibContext>((ctx) => ctx.close());

  class Zlib implements ZlibHandle {
    onerror?: (message: string, errno: number, code: string) => void;
    private readonly mode: number;
    private ctx: ZlibContext | null = null;
    private writeResult: Uint32Array | null = null;
    private writeCallback: (() => void) | null = null;
    private initDone = false;
    private writeInProgress = false;
    private pendingClose = false;
    private closed = false;

    constructor(mode: number) {
      check(Number.isInteger(mode) && mode >= NONE && mode <= UNZIP, 'invalid mode');
      this.mode = mode;
    }

    init(
      windowBits: number,
      level: number,
      memLevel: number,
      strategy: number,
      writeResult: Uint32Array,
      writeCallback: () => void,
      dictionary: unknown,
    ): void {
      const [wb, lv, ml, st] = [u32(windowBits), i32(level), u32(memLevel), u32(strategy)];
      check(writeResult instanceof Uint32Array, 'writeResult');
      const result = nodeBytes(writeResult).bytes;
      check(result.byteLength >= 8, 'writeResult'); // CHECK_GE(Length(), 2); detached: length 0
      check(typeof writeCallback === 'function', 'writeCallback');
      const dict = ArrayBuffer.isView(dictionary)
        ? new Uint8Array(nodeBytes(dictionary).bytes)
        : new Uint8Array(0);
      // Node writes the result at the start of the array's ArrayBuffer (`ab->Data()`).
      this.writeResult = new Uint32Array(result.buffer, 0, 2);
      this.writeCallback = writeCallback;
      this.initDone = true;
      // A second init() re-reads the options into the same context: the zlib stream continues.
      if (this.ctx === null) {
        this.ctx = new ZlibContext(getEngine, this.mode);
        dropped.register(this, this.ctx, this);
      }
      this.ctx.init(lv, wb, ml, st, dict);
    }

    close(): void {
      if (this.writeInProgress) {
        this.pendingClose = true;
        return;
      }
      this.pendingClose = false;
      this.closed = true;
      check(this.initDone, 'close before init');
      dropped.unregister(this);
      this.context().close();
    }

    write(...args: WriteArgs): void {
      this.startWrite(true, args);
    }

    writeSync(...args: WriteArgs): void {
      this.startWrite(false, args);
    }

    params(level: number, strategy: number): void {
      const [lv, st] = [i32(level), i32(strategy)];
      const err = guarded(() => this.context().setParams(lv, st));
      if (err) this.emitError(err);
    }

    reset(): void {
      if (this.writeInProgress)
        throw new Error('Cannot reset zlib stream while a write is in progress');
      const err = guarded(() => this.context().resetStream());
      if (err) this.emitError(err);
    }

    private context(): ZlibContext {
      check(this.ctx !== null, 'handle used before init');
      return this.ctx;
    }

    private startWrite(async: boolean, args: WriteArgs): void {
      check(args.length === 7, 'write(flush, in, in_off, in_len, out, out_off, out_len)');
      const [flushArg, input, inOff, inLen, out, outOff, outLen] = args;
      check(flushArg !== undefined, 'must provide flush value');
      const flush = u32(flushArg);
      check(FLUSHES.has(flush), 'Invalid flush value');
      let inView: Uint8Array | null = null;
      let detached = false;
      if (input !== null) {
        check(ArrayBuffer.isView(input), 'input is not a buffer');
        const [off, len] = [u32(inOff), u32(inLen)];
        inView = windowOf(input, off, len, 'input');
        detached = inView === null;
      }
      check(ArrayBuffer.isView(out), 'output is not a buffer');
      const [oOff, oLen] = [u32(outOff), u32(outLen)];
      const outWindow = windowOf(out, oOff, oLen, 'output');
      detached ||= outWindow === null;
      const outView = outWindow ?? new Uint8Array(0);

      check(this.initDone, 'write before init');
      check(!this.closed, 'already finalized');
      check(!this.writeInProgress, 'write in progress');
      check(!this.pendingClose, 'pending close');
      const ctx = this.context();
      ctx.loadEngine();
      // Taken now, for both forms (memory model, ZlibContext): the input and `out`'s geometry.
      const inPtr = detached ? DETACHED_ERROR : guarded(() => ctx.snapshot(inView));
      const inBytes = inView === null ? 0 : inView.byteLength;
      const outAt = {
        view: outView,
        length: outView.byteLength,
        isNull: isNullData(outView.buffer),
      };
      this.writeInProgress = true;
      const work = () =>
        isError(inPtr) ? inPtr : guarded(() => ctx.work(flush, inPtr, inBytes, outAt));
      /**
       * An internal failure (a broken check, a wasm trap — where Node's process would abort) is a
       * loud exception, never `onerror`: the write ends and a pending close runs; the original
       * exception still propagates, joined by the close's own if that throws too.
       */
      const settle = () => {
        let ended = false;
        try {
          const after = work();
          ended = true;
          return after;
        } finally {
          if (!ended) {
            this.writeInProgress = false;
            if (this.pendingClose) this.closeAfterFailure();
          }
        }
      };
      if (!async) {
        const after = settle();
        if (isError(after)) this.emitError(after);
        else if (this.checkError()) {
          this.updateWriteResult(after);
          this.writeInProgress = false;
        }
        return;
      }
      // Node's pool round trip, as async fs (`fs-io-turn.ts`): the work in one turn, its completion —
      // write in progress until then — in the next I/O completion turn.
      schedule(() => {
        const after = settle();
        complete(() => {
          this.writeInProgress = false;
          if (isError(after)) return this.emitError(after);
          if (!this.checkError()) return;
          this.updateWriteResult(after);
          try {
            (this.writeCallback as () => void).call(this);
          } finally {
            if (this.pendingClose) this.close();
          }
        });
      });
    }

    /** Runs inside a `finally` that rethrows the write's exception: a close failure is not dropped. */
    private closeAfterFailure(): void {
      try {
        this.close();
      } catch (e) {
        queueMicrotask(() => {
          throw e;
        });
      }
    }

    private updateWriteResult(after: { availIn: number; availOut: number }): void {
      const r = this.writeResult as Uint32Array;
      r[1] = after.availIn;
      r[0] = after.availOut;
    }

    private checkError(): boolean {
      const err = this.context().getErrorInfo();
      if (!err) return true;
      this.emitError(err);
      return false;
    }

    /** MakeCallback(onerror): Node runs the rest even when onerror throws. */
    private emitError(err: CompressionError): void {
      try {
        this.onerror?.call(this, err.message, err.err, err.code);
      } finally {
        this.writeInProgress = false; // no hope of rescue
        if (this.pendingClose) this.close();
      }
    }
  }

  return {
    Zlib,
    crc32(data, value) {
      check(ArrayBuffer.isView(data) || typeof data === 'string', 'crc32 data');
      check(Number.isInteger(value) && value >= 0 && value <= 0xffffffff, 'crc32 value');
      // Utf8Value: lone surrogates → U+FFFD, as TextEncoder.
      const bytes =
        typeof data === 'string' ? new TextEncoder().encode(data) : nodeBytes(data).bytes;
      return getEngine().crc32(bytes, value);
    },
  };
}
