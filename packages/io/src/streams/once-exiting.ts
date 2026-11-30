/**
 * A `Readable` once the process is exiting: what Node v24.16.0 does inside `push` / `read` / `next`
 * (`lib/internal/streams/readable.js`), no tick needed. The steps it puts on a tick are refused
 * where they are scheduled (`deferral.ts`); a guest that cleared `process._exiting` gets them.
 */
import { loopStopped, tickRefused } from '../deferral.ts';
import type { Readable, ReadableState } from './readable.ts';

export const exiting = (): boolean => loopStopped() || tickRefused();

/**
 * Node's `kSync` clears with the first `read(0)` a tick makes (`resume_`, `maybeReadMore_`,
 * `nReadingNextTick`); rifty's own steps need not read then. One microtask for all the streams
 * first used in this turn.
 */
let touched: ReadableState[] = [];
export function touch(state: ReadableState): void {
  if (!state.sync) return;
  touched.push(state);
  if (touched.length > 1) return;
  queueMicrotask(() => {
    const states = touched;
    touched = [];
    for (const s of states)
      if (!s.reading && !s.ended && s.length < s.highWaterMark) s.sync = false;
  });
}

/** `addChunk`: `'data'` at once for a chunk alone in a flowing stream that was read before. */
export function pushEmitsData(stream: Readable): boolean {
  const state = stream._readableState;
  return !state.sync && state.iterators === 0 && state.buffer.length === 1 && consumers(stream) > 0;
}

/** `'data'` listeners, an async iterator nobody asked yet aside: Node's attaches on `next()`. */
export const consumers = (stream: Readable): number =>
  stream.listenerCount('data') - stream._readableState.idleIterators;

/** `onEofChunk`: `'readable'` inside the call for a stream read before. Whether it was this. */
export function eofEmitsReadable(stream: Readable): boolean {
  const state = stream._readableState;
  if (!exiting() || state.sync || state.destroyed || state.errored) return false;
  if (stream.listenerCount('readable') > 0) stream.emit('readable');
  return true;
}
