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
  if (!state.sync || tickRefused()) return;
  touched.push(state);
  if (touched.length > 1) return;
  queueMicrotask(() => {
    const states = touched;
    touched = [];
    for (const s of states)
      if (!s.reading && !s.ended && s.length < s.highWaterMark) s.sync = false;
  });
}

/** Node's `readableListening`: a stream with a `'readable'` listener does not flow. */
export const readableListening = (stream: Readable): boolean =>
  stream.listenerCount('readable') > 0;

/** `addChunk`: `'data'` at once for a chunk alone in a flowing stream that was read before
 * (with a `'readable'` listener Node's is not flowing). */
export function pushEmitsData(stream: Readable): boolean {
  const state = stream._readableState;
  return (
    !state.sync &&
    state.iterators === 0 &&
    state.buffer.length === 1 &&
    !readableListening(stream) &&
    stream.listenerCount('data') > 0 &&
    !onlyIdleIterators(stream)
  );
}

/** Every `'data'` listener is an async iterator's nobody asked yet: Node's attaches on `next()`. */
export const onlyIdleIterators = (stream: Readable): boolean => {
  const idle = stream._readableState.idleIterators;
  return idle > 0 && stream.listenerCount('data') <= idle;
};

/** `onEofChunk`: `'readable'` inside the call for a stream read before. Whether it was this. */
export function eofEmitsReadable(stream: Readable): boolean {
  const state = stream._readableState;
  if (!exiting() || state.sync || state.destroyed || state.errored) return false;
  state.eofTold = true;
  if (stream.listenerCount('readable') > 0) stream.emit('readable');
  return true;
}
