/**
 * Node v24.16.0's own `flowing` / `readableListening` / `kSync` (`lib/internal/streams/readable.js`),
 * kept beside rifty's `flowing` by the transitions Node makes them in: `on('data' | 'readable')` (and
 * no other way a listener gets there), `removeListener` / `removeAllListeners` through a tick,
 * `resume()`, `pause()`, the async iterator's own listener. Tracked always, read only once the
 * process is exiting (`once-exiting.ts`): before it a stream behaves as it did without this file
 * (`isolate-host/tests/streams-before-exit.ts`). The core itself is replaced by Node's
 * (`backlog/runtime-js/stream-core-node-sources`), which takes this file with it.
 * One object: a top-level name of its own per function costs `guest.js` heap
 * (`backlog/perf/isolate-guest-bundle-minify-whitespace`, «Floor and names»).
 */
import { deferTick, loopStopped, tickRefused } from '../deferral.ts';
import { EventEmitter } from '../event-emitter.ts';
import { type SafeMapLike, primordials } from '../primordials/node-primordials.ts';
import type { Readable, ReadableState } from './readable.ts';

type Listener = (...args: unknown[]) => void;

export interface NodeFlow {
  /** Node's `kSync`: no `_read` has returned yet, or one is running. */
  sync: boolean;
  /** `'readable'` came inside `push(null)`: the tick of a listener added before adds none. */
  eofTold: boolean;
  /** Async iterators asked for a chunk (Node's read with `read()`), and those not asked yet. */
  iterators: number;
  idle: number;
  /** Of the asked ones, those whose `'readable'` listener (Node's) is still there. */
  attached: number;
  listening: boolean;
  flowing: boolean | null;
  paused: boolean;
  /** Node's `resumeScheduled`; whether ours emitted `'resume'` since. */
  scheduled: boolean;
  emitted: boolean;
  /** The `'resume'` listeners Node's tick called and ours did not. */
  owed: Listener[] | null;
  /** rifty's own `'data'` listener being added, or `'pause'`: not a consumer's. */
  internal: unknown;
}

export const nodeFlow = {
  /** By the stream, and by the state it was born with: a `Proxy` of a stream is that stream. */
  flows: null as SafeMapLike<object, NodeFlow> | null,

  create(stream: object, state?: object): NodeFlow {
    const node: NodeFlow = {
      sync: true,
      eofTold: false,
      iterators: 0,
      idle: 0,
      attached: 0,
      listening: false,
      flowing: null,
      paused: false,
      scheduled: false,
      emitted: false,
      owed: null,
      internal: null,
    };
    nodeFlow.flows ??= new primordials.SafeWeakMap<object, NodeFlow>();
    nodeFlow.flows.set(stream, node);
    if (state !== undefined) nodeFlow.flows.set(state, node);
    return node;
  },

  /** Never read off `_readableState`: a guest may replace, copy or proxy it. */
  of: (stream: Readable): NodeFlow =>
    nodeFlow.flows?.get(stream) ??
    nodeFlow.flows?.get(stream._readableState) ??
    nodeFlow.create(stream),

  touched: [] as [NodeFlow, ReadableState][],

  /**
   * Node's `kSync` clears with the first `read(0)` a tick makes (`resume_`, `maybeReadMore_`,
   * `nReadingNextTick`); rifty's own steps need not read then. One microtask for all the streams
   * first used in this turn.
   */
  touch(node: NodeFlow, state: ReadableState): void {
    if (!node.sync || tickRefused()) return;
    nodeFlow.touched.push([node, state]);
    if (nodeFlow.touched.length > 1) return;
    queueMicrotask(() => {
      const states = nodeFlow.touched;
      nodeFlow.touched = [];
      for (const [n, s] of states)
        if (!s.reading && !s.ended && s.length < s.highWaterMark) n.sync = false;
    });
  },

  gone: (state: ReadableState): boolean => state.destroyed || state.endEmitted,

  readableCount: (stream: Readable): number =>
    stream.listenerCount('readable') + nodeFlow.of(stream).attached,

  /** `Readable.prototype.resume`. */
  resume(stream: Readable): void {
    const state = stream._readableState;
    if (nodeFlow.gone(state)) return;
    const node = nodeFlow.of(stream);
    if (!node.flowing) {
      node.flowing = !node.listening;
      if (!node.scheduled) {
        node.scheduled = true;
        node.emitted = false;
        nodeFlow.touch(node, state);
        deferTick(() => nodeFlow.tick(stream));
      }
    }
    node.paused = false;
  },

  /** `resume_`: Node emits `'resume'`; ours, unless an explicit `resume()` did, owes it. */
  tick(stream: Readable): void {
    const node = nodeFlow.of(stream);
    if (loopStopped() && tickRefused()) return;
    node.scheduled = false;
    if (!node.emitted)
      node.owed = EventEmitter.prototype.rawListeners.call(stream, 'resume') as Listener[];
  },

  /** Ours emitted it, or (ticks refused) those whom Node's tick told before the exit hear it now. */
  resumed(stream: Readable): void {
    const node = nodeFlow.of(stream);
    const { owed } = node;
    node.owed = null;
    if (!tickRefused()) {
      node.emitted = true;
      stream.emit('resume');
    } else for (const listener of owed ?? []) listener.call(stream);
  },

  /** `Readable.prototype.pause`. */
  pause(stream: Readable): void {
    const node = nodeFlow.of(stream);
    if (node.internal === 'pause' || nodeFlow.gone(stream._readableState)) return;
    node.flowing = false;
    node.paused = true;
  },

  /** An async iterator's first `next()`: `stream.on('readable', next)`. */
  iterates(stream: Readable): void {
    const node = nodeFlow.of(stream);
    node.iterators += 1;
    node.attached += 1;
    if (stream._readableState.endEmitted || node.listening) return;
    node.listening = true;
    node.flowing = false;
  },

  /** The iterator ends; Node's listener with it, unless a `next()` still waits. */
  iterated(stream: Readable, waits: boolean): void {
    const node = nodeFlow.of(stream);
    node.iterators -= 1;
    if (waits) return;
    if (node.attached > 0) node.attached -= 1;
    deferTick(() => nodeFlow.update(stream));
  },

  /** `updateReadableListening`, on a tick. */
  update(stream: Readable): void {
    if (loopStopped() && tickRefused()) return;
    const node = nodeFlow.of(stream);
    node.listening = nodeFlow.readableCount(stream) > 0;
    if (node.scheduled && !node.paused) node.flowing = true;
    else if (stream.listenerCount('data') > node.idle + node.iterators) nodeFlow.resume(stream);
    else if (!node.listening) node.flowing = null;
  },

  /** Node's own `Readable.prototype` members for listeners, named as the emitter's they replace. */
  listenerMethods(): Readonly<Record<string, unknown>> {
    const methods = {
      addListener: function (this: Readable, event: string | symbol, listener: Listener): Readable {
        EventEmitter.prototype.on.call(this, event, listener);
        const state = this._readableState;
        if (state === undefined) return this;
        const node = nodeFlow.of(this);
        if (node.internal === listener) return this;
        if (event === 'data') {
          if (nodeFlow.readableCount(this) > 0) node.listening = true;
          if (node.flowing !== false) nodeFlow.resume(this);
        } else if (event === 'readable' && !state.endEmitted && !node.listening) {
          node.listening = true;
          node.flowing = false;
        }
        return this;
      },
      removeListener: function (
        this: Readable,
        event: string | symbol,
        listener: Listener,
      ): Readable {
        EventEmitter.prototype.removeListener.call(this, event, listener);
        if (event === 'readable' && this._readableState !== undefined)
          deferTick(() => nodeFlow.update(this));
        return this;
      },
      removeAllListeners: function (this: Readable, event?: string | symbol): Readable {
        // biome-ignore lint/style/noArguments: no argument and `undefined` differ, and its length is 1.
        EventEmitter.prototype.removeAllListeners.apply(this, arguments as never);
        if ((event === 'readable' || event === undefined) && this._readableState !== undefined) {
          nodeFlow.of(this).attached = 0;
          deferTick(() => nodeFlow.update(this));
        }
        return this;
      },
    };
    return {
      on: methods.addListener,
      off: methods.removeListener,
      ...methods,
    };
  },
};
