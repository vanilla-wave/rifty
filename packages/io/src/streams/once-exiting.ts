/**
 * A `Readable` once the process is exiting: what Node v24.16.0 does inside `push` / `read` / `next`
 * (`lib/internal/streams/readable.js`), no tick needed. The steps it puts on a tick are refused
 * where they are scheduled (`deferral.ts`); a guest that cleared `process._exiting` gets them.
 */
import { loopStopped, tickRefused } from '../deferral.ts';
import type { NodeFlow } from './node-flowing.ts';
import type { Readable, ReadableState } from './readable.ts';

export const exiting = (): boolean => loopStopped() || tickRefused();

/**
 * Node's `kSync` clears with the first `read(0)` a tick makes (`resume_`, `maybeReadMore_`,
 * `nReadingNextTick`); rifty's own steps need not read then. One microtask for all the streams
 * first used in this turn.
 */
let touched: [NodeFlow, ReadableState][] = [];
export function touch(node: NodeFlow, state: ReadableState): void {
  if (!node.sync || tickRefused()) return;
  touched.push([node, state]);
  if (touched.length > 1) return;
  queueMicrotask(() => {
    const states = touched;
    touched = [];
    for (const [n, s] of states)
      if (!s.reading && !s.ended && s.length < s.highWaterMark) n.sync = false;
  });
}

/** `addChunk`: `'data'` at once for a chunk alone in a flowing stream that was read before
 * (Node's `flowing`: `node-flowing.ts`). */
export function pushEmitsData(stream: Readable): boolean {
  const state = stream._readableState;
  return (
    state.node.flowing === true &&
    !state.node.sync &&
    state.buffer.length === 1 &&
    stream.listenerCount('data') > state.node.idle + state.node.iterators
  );
}

/** Every `'data'` listener is an async iterator's nobody asked yet: Node's attaches on `next()`. */
export const onlyIdleIterators = (stream: Readable): boolean => {
  const idle = stream._readableState.node.idle;
  return idle > 0 && stream.listenerCount('data') <= idle;
};

/** `onEofChunk`: `'readable'` inside the call for a stream read before. Whether it was this. */
export function eofEmitsReadable(stream: Readable): boolean {
  const state = stream._readableState;
  if (!exiting() || state.node.sync || state.destroyed || state.errored) return false;
  state.node.eofTold = true;
  if (stream.listenerCount('readable') > 0) stream.emit('readable');
  return true;
}
