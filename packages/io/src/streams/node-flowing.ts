/**
 * Node v24.16.0's own `flowing` / `readableListening` (`lib/internal/streams/readable.js`), kept
 * beside rifty's `flowing` by the transitions Node makes them in: `on('data' | 'readable')` (and no
 * other way a listener gets there), `removeListener` / `removeAllListeners` through a tick,
 * `resume()`, `pause()`. Read once the process is exiting (`once-exiting.ts`); before it only for
 * the `'resume'` event Node's `on('data')` emits. The core itself is replaced by Node's
 * (`backlog/runtime-js/stream-core-node-sources`).
 * One object: a top-level name of its own per function costs `guest.js` heap
 * (`backlog/perf/isolate-guest-bundle-minify-whitespace`, «Floor and names»).
 */
import { deferTick, tickRefused } from '../deferral.ts';
import { EventEmitter } from '../event-emitter.ts';
import { touch } from './once-exiting.ts';
import type { Readable } from './readable.ts';

export interface NodeFlow {
  listening: boolean;
  flowing: boolean | null;
  paused: boolean;
  /** Node's `resumeScheduled`. */
  scheduled: boolean;
  /** Asked iterators whose own `'readable'` listener (Node's) is still there. */
  iterators: number;
  /** Its tick emits `'resume'`; an explicit `resume()` of ours has not. */
  owed: boolean;
}

type Listener = (...args: unknown[]) => void;

export const nodeFlow = {
  create: (): NodeFlow => ({
    listening: false,
    flowing: null,
    paused: false,
    scheduled: false,
    iterators: 0,
    owed: false,
  }),

  readableCount: (stream: Readable): number =>
    stream.listenerCount('readable') + stream._readableState.node.iterators,

  /** `Readable.prototype.resume`. */
  resume(stream: Readable): void {
    const { node } = stream._readableState;
    if (!node.flowing) {
      node.flowing = !node.listening;
      if (!node.scheduled) {
        node.scheduled = true;
        node.owed = !tickRefused();
        if (node.owed) deferTick(() => nodeFlow.tick(stream));
      }
    }
    node.paused = false;
  },

  /** `resume_`: the event, unless ours came first. Before the flow it schedules, as Node's. */
  tick(stream: Readable): void {
    const { node } = stream._readableState;
    if (!node.scheduled || tickRefused()) return;
    node.scheduled = false;
    if (!node.owed) return;
    node.owed = false;
    stream.emit('resume');
  },

  /** `Readable.prototype.pause`. */
  pause(stream: Readable): void {
    const { node } = stream._readableState;
    node.flowing = false;
    node.paused = true;
  },

  /** An async iterator's first `next()`: `stream.on('readable', next)`. */
  iterates(stream: Readable): void {
    const { endEmitted, node } = stream._readableState;
    node.iterators += 1;
    if (endEmitted || node.listening) return;
    node.listening = true;
    node.flowing = false;
  },

  /** The iterator ends: `stream.off('readable', next)`. */
  iterated(stream: Readable): void {
    const { node } = stream._readableState;
    if (node.iterators > 0) node.iterators -= 1;
    deferTick(() => nodeFlow.update(stream));
  },

  /** `updateReadableListening`, on a tick. */
  update(stream: Readable): void {
    const { node } = stream._readableState;
    node.listening = nodeFlow.readableCount(stream) > 0;
    if (node.scheduled && !node.paused) node.flowing = true;
    else if (stream.listenerCount('data') > 0) {
      nodeFlow.resume(stream);
      touch(stream._readableState);
    } else if (!node.listening) node.flowing = null;
  },

  /** Node's own `Readable.prototype` members for listeners. */
  listenerMethods(): Readonly<Record<string, unknown>> {
    function on(this: Readable, event: string | symbol, listener: Listener): Readable {
      EventEmitter.prototype.on.call(this, event, listener);
      const state = this._readableState;
      if (state === undefined) return this;
      if (event === 'data') {
        state.node.listening = nodeFlow.readableCount(this) > 0;
        if (state.node.flowing !== false) nodeFlow.resume(this);
      } else if (event === 'readable' && !state.endEmitted && !state.node.listening) {
        state.node.listening = true;
        state.node.flowing = false;
      }
      return this;
    }
    function removeListener(this: Readable, event: string | symbol, listener: Listener): Readable {
      EventEmitter.prototype.removeListener.call(this, event, listener);
      if (event === 'readable') deferTick(() => nodeFlow.update(this));
      return this;
    }
    function removeAllListeners(this: Readable, ...events: [(string | symbol)?]): Readable {
      EventEmitter.prototype.removeAllListeners.apply(this, events);
      if (events[0] === 'readable' || events[0] === undefined) {
        if (this._readableState !== undefined) this._readableState.node.iterators = 0;
        deferTick(() => nodeFlow.update(this));
      }
      return this;
    }
    return { on, addListener: on, removeListener, off: removeListener, removeAllListeners };
  },
};
