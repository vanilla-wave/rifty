/**
 * A `Readable` once the process is exiting: what Node v24.16.0 does inside `push` / `read` / `next`
 * (`lib/internal/streams/readable.js`), no tick needed. The steps it puts on a tick are refused
 * where they are scheduled (`deferral.ts`); a guest that cleared `process._exiting` gets them.
 */
import { loopStopped, tickRefused } from '../deferral.ts';
import { nodeFlow } from './node-flowing.ts';
import type { Readable } from './readable.ts';

export const exiting = (): boolean => loopStopped() || tickRefused();

/** `addChunk`: `'data'` at once for a chunk alone in a flowing stream that was read before
 * (Node's `flowing`: `node-flowing.ts`). */
export function pushEmitsData(stream: Readable): boolean {
  const node = nodeFlow.of(stream);
  return (
    node.flowing === true &&
    !node.sync &&
    stream._readableState.buffer.length === 1 &&
    stream.listenerCount('data') > node.idle + node.iterators
  );
}

/** Every `'data'` listener is an async iterator's nobody asked yet: Node's attaches on `next()`. */
export const onlyIdleIterators = (stream: Readable): boolean => {
  const { idle } = nodeFlow.of(stream);
  return idle > 0 && stream.listenerCount('data') <= idle;
};

/** `onEofChunk`: `'readable'` inside the call for a stream read before. Whether it was this. */
export function eofEmitsReadable(stream: Readable): boolean {
  const state = stream._readableState;
  const node = nodeFlow.of(stream);
  if (!exiting() || node.sync || state.destroyed || state.errored) return false;
  node.eofTold = true;
  if (stream.listenerCount('readable') > 0) stream.emit('readable');
  return true;
}
