import type { ReadableState } from './readable.ts';

/**
 * Once exiting, whether a push emits `'data'` at once — what Node's `addChunk` / `onEofChunk`
 * do with no tick: a chunk alone in a flowing stream whose `_read` has returned before, or the
 * rest of the buffer at the end; nothing for an async iterator: it reads (`next()`), then waits
 * for a `'readable'` that never comes.
 */
export function pushEmitsData(state: ReadableState, dataListeners: number): boolean {
  if (state.sync || state.iterators > 0) return false;
  return state.ended || (state.buffer.length === 1 && dataListeners > 0);
}
