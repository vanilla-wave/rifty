/**
 * Node-compatible `node:stream.pipeline` / `finished` — owned by `@riftydev/io`
 * per ADR-0012.
 *
 * Node contract (ADR-0034):
 *   - `pipeline(a, b, c, cb?)` wires `a → b → c`, resolves when the last stage
 *     emits `finish` (writable) or `end` (readable).
 *   - Any error in any stage → `destroy(err)` on every OTHER stage, then
 *     cb/reject. Stops a producer from pumping into a dead sink.
 *   - cb and promise resolution fire exactly once.
 *
 * Error absorbers stay attached after the first error: `destroy(err)` on an
 * upstream stage emits `'error'` next tick with no listener → unhandled throw.
 * Mirrors Node's `eos()` holding an error-listener until all streams close.
 */

import { invalidArgType } from '../buffer-codec.ts';
import { NotImplementedError } from '../errors.ts';
import type { EventEmitter } from '../event-emitter.ts';
import type { Readable } from './readable.ts';
import type { Writable } from './writable.ts';

/**
 * Duck-shape the pipeline understands: emits `error`/`end`/`finish`, can be
 * `destroy()`'d. Readable/Writable/Duplex satisfy it; loose so future
 * Node-shape streams plug in without touching this file. `pipe`/`write` are
 * optional so a sink-only stage need not pretend to expose `pipe`.
 */
interface PipelineStage extends EventEmitter {
  destroy?(err?: Error): unknown;
  pipe?(dest: PipelineStage): unknown;
  write?(chunk: unknown, ...rest: unknown[]): unknown;
}

/**
 * Reject non-stream args BEFORE `pipe()` wiring. Without this,
 * `pipeline(readable, {})` reached the pipe loop and called `dest.write(...)`
 * on a plain object → `dest.write is not a function`, with no hint the bad
 * argument was `{}` at position 1. Required shape is just `on(event, handler)`
 * (the EventEmitter surface); `pipe`/`write` are checked at wiring time, so a
 * leaf stage without them stays valid.
 */
function isPipelineStreamShape(v: unknown): v is PipelineStage {
  if (v === null || typeof v !== 'object') return false;
  const candidate = v as { on?: unknown };
  return typeof candidate.on === 'function';
}

interface Abortable {
  abort(): void;
}

/** Node `isRequest`: an http `ClientRequest` (or the `request` package's). */
function isRequest(value: unknown): value is Abortable {
  const v = value as { setHeader?: unknown; abort?: unknown } | null | undefined;
  return typeof v?.setHeader === 'function' && typeof v.abort === 'function';
}

/** Node `isDestroyed` (`internal/streams/utils.js`). */
function isDestroyed(stage: PipelineStage): boolean {
  const s = stage as {
    destroyed?: unknown;
    _readableState?: { destroyed?: unknown };
    _writableState?: { destroyed?: unknown };
  };
  return (
    s.destroyed === true ||
    s._readableState?.destroyed === true ||
    s._writableState?.destroyed === true
  );
}

/** Node `destroyer` (`internal/streams/destroy.js`): a client request, or a response's, is aborted. */
function destroyer(stage: PipelineStage, err: Error): void {
  if (isDestroyed(stage)) return;
  const req = (stage as { req?: unknown }).req;
  if (isRequest(stage)) stage.abort();
  else if (isRequest(req)) req.abort();
  else stage.destroy?.(err);
}

type PipelineCallback = (err: Error | undefined, value: undefined) => void;

/** With a callback Node returns the last stream; without one, a Promise. */
export function pipeline(...args: [...unknown[], PipelineCallback]): unknown;
export function pipeline(...streams: unknown[]): Promise<void>;
export function pipeline(...streams: unknown[]): unknown {
  const cb =
    typeof streams[streams.length - 1] === 'function'
      ? (streams.pop() as PipelineCallback)
      : undefined;
  return run(streams, cb);
}

/**
 * `stream/promises.pipeline`: never a callback — a trailing function is a stage, as in Node; a
 * trailing options object (`{ signal, end }`) is a declared gap. What it refuses rejects.
 */
export function pipelinePromise(...streams: unknown[]): Promise<void> {
  try {
    if (isOptions(streams[streams.length - 1]))
      throw new NotImplementedError('stream/promises.pipeline.options');
    return run(streams, undefined) as Promise<void>;
  } catch (error) {
    return Promise.reject(error);
  }
}

/** Node's rule: a trailing object that is no stream and no iterable. */
function isOptions(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<PropertyKey, unknown>;
  return (
    !isStream(value) &&
    !isWebStream(value) &&
    typeof v[Symbol.iterator] !== 'function' &&
    typeof v[Symbol.asyncIterator] !== 'function'
  );
}

function run(streams: unknown[], cb: PipelineCallback | undefined): unknown {
  for (let i = 0; i < streams.length; i++) {
    if (isWebStream(streams[i])) throw new NotImplementedError('stream.pipeline.webStream');
    if (!isPipelineStreamShape(streams[i])) {
      throw new TypeError(
        `pipeline: argument must be a stream (index ${i} received a non-stream value)`,
      );
    }
  }
  const chain = streams as (Readable | Writable)[];
  const p = new Promise<void>((resolve, reject) => {
    let settled = false;
    /**
     * Per-stage error absorbers — kept attached until the pipeline has settled
     * AND destroy()-triggered errors have drained on the microtask queue.
     * Without these, `destroy(err)`'s deferred `emit('error', err)` throws on a
     * stream with no listener.
     */
    const absorbers: Array<{ stage: PipelineStage; handler: (err: unknown) => void }> = [];
    // `pipeline.js` `destroyer`: a stage that has closed is not destroyed again.
    const closed = new Set<PipelineStage>();
    const onClose: Array<{ stage: PipelineStage; handler: () => void }> = [];
    const detachAbsorbers = (): void => {
      for (const { stage, handler } of absorbers) stage.removeListener('error', handler);
      absorbers.length = 0;
      for (const { stage, handler } of onClose) stage.removeListener('close', handler);
      onClose.length = 0;
    };
    const destroyAll = (err: Error, except?: PipelineStage): void => {
      for (const stage of chain as PipelineStage[]) {
        if (stage === except || closed.has(stage)) continue;
        try {
          destroyer(stage, err);
        } catch {
          // destroy() throwing mid-cleanup must not mask the original error
        }
      }
    };
    const onError = (err: unknown, source: PipelineStage): void => {
      if (settled) return;
      settled = true;
      const error = err instanceof Error ? err : new Error(String(err));
      destroyAll(error, source);
      cb?.(error, undefined);
      reject(error);
      // Detach on the next tick: destroy() schedules error emits via microtask,
      // so we must still be the listener when they fire. Two passes suffice for
      // our `queueMicrotask`-based destroy() impl.
      queueMicrotask(() => queueMicrotask(detachAbsorbers));
    };
    const onTerminus = (): void => {
      if (settled) return;
      settled = true;
      cb?.(undefined, undefined);
      resolve();
      detachAbsorbers();
    };
    // Absorbers double as the first-error trigger via `onError`.
    for (const stage of chain as PipelineStage[]) {
      if (!stage) continue;
      const handler = (err: unknown): void => onError(err, stage);
      stage.on('error', handler);
      absorbers.push({ stage, handler });
      const close = (): void => {
        closed.add(stage);
      };
      stage.on('close', close);
      onClose.push({ stage, handler: close });
    }
    for (let i = 0; i < chain.length - 1; i++) {
      const src = chain[i];
      const dst = chain[i + 1] as Writable;
      if (src && 'pipe' in src && typeof (src as Readable).pipe === 'function') {
        // Node's pipeline pipes `{end: false}` and ends each stage itself — stdio included.
        (src as Readable).pipe(dst, { end: false });
        src.once('end', () => dst.end());
      }
    }
    // Settle on the last stage's `finish`/`end`.
    const last = chain[chain.length - 1] as PipelineStage | undefined;
    if (last) {
      last.on('finish', onTerminus);
      last.on('end', onTerminus);
    }
  });
  if (cb === undefined) return p;
  // The cb is the error path: the promise only settles, never surfaces.
  p.catch(() => {});
  return chain[chain.length - 1];
}

/** Anything with `on` (rifty's sockets are streams with no more), or a web stream. */
function isStream(value: unknown): boolean {
  const v = value as Record<string, unknown> | null | undefined;
  if (v === null || v === undefined) return false;
  return [v.on, v.getReader, v.getWriter].some((member) => typeof member === 'function');
}

/**
 * Node waits on a web stream's internal closed promise; a host web stream shows its end only to
 * its reader (`for await`, `pipeTo`, `tee` hold internal ones): `finished`/`pipeline` over one are
 * loud until Node's web streams (backlog runtime-js/stream-web-streams-in-finished-pipeline).
 */
function isWebStream(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (typeof v.on === 'function') return false;
  if ([v.getReader, v.getWriter].some((m) => typeof m === 'function')) return true;
  // A `TransformStream`: Node's pipeline takes it as a stage.
  const { readable, writable } = v as { readable?: { getReader?: unknown }; writable?: unknown };
  return typeof readable?.getReader === 'function' && isWebStream(writable);
}

type FinishedCallback = (err?: Error) => void;

/** With a callback Node returns its cleanup (detaches the listeners); without one, a Promise. */
export function finished(stream: EventEmitter, cb: FinishedCallback): () => void;
export function finished(stream: EventEmitter, options: unknown, cb: FinishedCallback): () => void;
export function finished(stream: EventEmitter, options?: unknown): Promise<void>;
export function finished(stream: EventEmitter, ...rest: unknown[]): Promise<void> | (() => void) {
  // `(stream, options, cb)`, `(stream, cb)`, or `stream/promises`' `(stream, options)`.
  const [options, cb] = (
    rest.length > 1 ? rest : typeof rest[0] === 'object' ? [rest[0]] : [undefined, rest[0]]
  ) as [unknown, FinishedCallback | undefined];
  const invalid = !isStream(stream)
    ? invalidArgType('stream', 'an instance of ReadableStream, WritableStream, or Stream', stream)
    : isWebStream(stream)
      ? new NotImplementedError('stream.finished.webStream')
      : options !== undefined && options !== null
        ? new NotImplementedError('stream.finished.options')
        : null;
  // Node's callback form throws at the call; its promise rejects.
  if (invalid !== null && cb !== undefined) throw invalid;
  const listeners: [string, (err?: unknown) => void][] = [];
  const promise = new Promise<void>((resolve, reject) => {
    if (invalid !== null) throw invalid;
    let done = false;
    const finish = (err?: Error): void => {
      if (done) return;
      done = true;
      if (err) {
        // The callback is the error path; what throws in here stays a loud rejection.
        if (cb === undefined) reject(err);
        else {
          cb(err);
          resolve();
        }
      } else {
        cb?.();
        resolve();
      }
    };
    listeners.push(
      ['end', () => finish()],
      ['finish', () => finish()],
      ['close', () => finish()],
      ['error', (e) => finish(e as Error)],
    );
    for (const [event, listener] of listeners) stream.on(event, listener);
  });
  if (cb === undefined) return promise;
  return () => {
    for (const [event, listener] of listeners) stream.removeListener(event, listener);
  };
}
