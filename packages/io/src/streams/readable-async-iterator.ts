import { loopStopped } from '../deferral.ts';
import { nodeFlow } from './node-flowing.ts';
import { exiting } from './once-exiting.ts';
import type { Readable } from './readable.ts';

/**
 * The hand-rolled async iterator shared by `[Symbol.asyncIterator]` and
 * `iterator({ destroyOnReturn })`. `destroyOnReturn` (default `true` for the
 * Symbol path) controls whether an early `return()`/`break`/`throw` ALSO
 * destroys the source: `true` mirrors Node's default (signal the producer the
 * consumer is gone); `false` detaches the listeners but leaves the stream
 * undestroyed and resumable (Node's `destroyOnReturn:false`).
 */
export function createAsyncIterator(
  stream: Readable,
  destroyOnReturn: boolean,
): AsyncIterableIterator<unknown> {
  let resolveNext: ((v: IteratorResult<unknown>) => void) | null = null;
  let rejectNext: ((err: unknown) => void) | null = null;
  const pending: unknown[] = [];
  let sourceEnded = false;
  let error: unknown = null;
  let cleanedUp = false;
  let asked = false;
  const state = stream._readableState;
  /** Set only when `next()` returns `{done:true}` because the consumer fully
   *  drained the stream — distinguishes natural completion from early
   *  termination (break/return/throw before draining). */
  let naturallyDrained = false;

  const onData = (chunk: unknown): void => {
    // Node's iterator reads on its own `'readable'` listener, which a guest may have removed.
    if (loopStopped() && asked && state.node.attached === 0) return;
    if (resolveNext) {
      const r = resolveNext;
      resolveNext = null;
      rejectNext = null;
      r({ value: chunk, done: false });
    } else {
      pending.push(chunk);
    }
  };
  const onReadable = (): void => {
    const chunk = state.destroyed ? null : stream.read();
    if (chunk !== null) onData(chunk);
  };
  const onEnd = (): void => {
    sourceEnded = true;
    // Wake a pending next() only if nothing is buffered; otherwise the
    // consumer is mid-iteration and sees end naturally.
    if (pending.length === 0 && resolveNext) {
      const r = resolveNext;
      resolveNext = null;
      rejectNext = null;
      naturallyDrained = true;
      r({ value: undefined, done: true });
    }
  };
  const onError = (err: unknown): void => {
    error = err;
    if (rejectNext) {
      const rj = rejectNext;
      resolveNext = null;
      rejectNext = null;
      rj(err);
    }
  };

  const cleanup = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (asked) nodeFlow.iterated(stream, resolveNext !== null);
    else if (attached) state.node.idle -= 1;
    stream.removeListener('data', onData);
    stream.removeListener('end', onEnd);
    stream.removeListener('error', onError);
    // Pause to stop emitting; if iteration ended before the consumer drained,
    // also destroy — Node's iterator return() does this so the producer
    // learns the consumer is gone. `destroyOnReturn:false` skips the destroy
    // (the stream stays resumable), but still detaches the listeners above.
    state.node.internal = 'pause';
    stream.pause();
    state.node.internal = null;
    if (destroyOnReturn && !naturallyDrained && !error && !stream._readableState.destroyed) {
      stream.destroy();
    }
  };

  // Once exiting Node's way: `read()`, then a `'readable'` to wait for.
  const attached = !exiting();
  if (attached) {
    state.node.idle += 1;
    // Not Node's: its iterator listens on its first `next()`, to `'readable'` (`nodeFlow.iterates`).
    state.node.internal = onData;
    stream.on('data', onData);
    state.node.internal = null;
  }
  stream.on('end', onEnd);
  stream.on('error', onError);

  const iter: AsyncIterableIterator<unknown> = {
    next: (): Promise<IteratorResult<unknown>> => {
      if (!asked) {
        asked = true;
        if (attached) state.node.idle -= 1;
        nodeFlow.iterates(stream);
      }
      if (error) {
        const err = error;
        error = null;
        cleanup();
        return Promise.reject(err);
      }
      if (pending.length > 0) {
        return Promise.resolve({ value: pending.shift(), done: false });
      }
      if (sourceEnded) {
        naturallyDrained = true;
        cleanup();
        return Promise.resolve({ value: undefined, done: true });
      }
      if (exiting()) {
        // Node's generator answers one `next()` at a time.
        if (resolveNext !== null) return new Promise(() => {});
        const chunk = state.destroyed ? null : stream.read();
        if (chunk !== null) return Promise.resolve({ value: chunk, done: false });
        stream.once('readable', onReadable);
      }
      return new Promise<IteratorResult<unknown>>((resolve, reject) => {
        resolveNext = (r) => {
          if (r.done) cleanup();
          resolve(r);
        };
        rejectNext = (err) => {
          cleanup();
          reject(err);
        };
      });
    },
    return: (value?: unknown): Promise<IteratorResult<unknown>> => {
      cleanup();
      return Promise.resolve({ value, done: true });
    },
    throw: (err?: unknown): Promise<IteratorResult<unknown>> => {
      cleanup();
      return Promise.reject(err);
    },
    [Symbol.asyncIterator](): AsyncIterableIterator<unknown> {
      return iter;
    },
  };
  return iter;
}
