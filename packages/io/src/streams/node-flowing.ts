/**
 * Node v24.16.0's own `flowing` / `readableListening` (`lib/internal/streams/readable.js`), kept
 * beside rifty's `flowing` by the transitions Node makes them in: `on('data' | 'readable')` (and no
 * other way a listener gets there), `removeListener` / `removeAllListeners` through a tick,
 * `resume()`, `pause()`. Read once the process is exiting (`once-exiting.ts`); before it only for
 * the `'resume'` event Node's `on('data')` emits. The core itself is replaced by Node's
 * (`backlog/runtime-js/stream-core-node-sources`).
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
  /** Its tick emits `'resume'`; an explicit `resume()` of ours has not. */
  owed: boolean;
}

export const createNodeFlow = (): NodeFlow => ({
  listening: false,
  flowing: null,
  paused: false,
  scheduled: false,
  owed: false,
});

const readableCount = (stream: Readable): number =>
  stream.listenerCount('readable') + stream._readableState.iterators;

/** `Readable.prototype.resume`. */
export function nodeResume(stream: Readable): void {
  const node = stream._readableState.node;
  if (!node.flowing) {
    node.flowing = !node.listening;
    if (!node.scheduled) {
      node.scheduled = true;
      node.owed = !tickRefused();
      if (node.owed) deferTick(() => resumeTick(stream));
    }
  }
  node.paused = false;
}

/** `resume_`: the event, unless ours came first. Before the flow it schedules, as Node's. */
export function resumeTick(stream: Readable): void {
  const { node } = stream._readableState;
  if (!node.scheduled || tickRefused()) return;
  node.scheduled = false;
  if (!node.owed) return;
  node.owed = false;
  stream.emit('resume');
}

/** `Readable.prototype.pause`. */
export function nodePause(stream: Readable): void {
  const node = stream._readableState.node;
  node.flowing = false;
  node.paused = true;
}

/** An async iterator's first `next()`: `stream.on('readable', next)`. */
export function nodeIterates(stream: Readable): void {
  const state = stream._readableState;
  if (state.endEmitted || state.node.listening) return;
  state.node.listening = true;
  state.node.flowing = false;
}

/** `updateReadableListening`, on a tick. */
function updateListening(stream: Readable): void {
  const { node } = stream._readableState;
  node.listening = readableCount(stream) > 0;
  if (node.scheduled && !node.paused) node.flowing = true;
  else if (stream.listenerCount('data') > 0) {
    nodeResume(stream);
    touch(stream._readableState);
  } else if (!node.listening) node.flowing = null;
}

type Listener = (...args: unknown[]) => void;

function on(this: Readable, event: string | symbol, listener: Listener): Readable {
  EventEmitter.prototype.on.call(this, event, listener);
  const state = this._readableState;
  if (state === undefined) return this;
  if (event === 'data') {
    state.node.listening = readableCount(this) > 0;
    if (state.node.flowing !== false) nodeResume(this);
  } else if (event === 'readable' && !state.endEmitted && !state.node.listening) {
    state.node.listening = true;
    state.node.flowing = false;
  }
  return this;
}

function removeListener(this: Readable, event: string | symbol, listener: Listener): Readable {
  EventEmitter.prototype.removeListener.call(this, event, listener);
  if (event === 'readable') deferTick(() => updateListening(this));
  return this;
}

function removeAllListeners(this: Readable, ...events: [(string | symbol)?]): Readable {
  EventEmitter.prototype.removeAllListeners.apply(this, events);
  if (events[0] === 'readable' || events[0] === undefined) deferTick(() => updateListening(this));
  return this;
}

/** Node's own `Readable.prototype` members for listeners. */
export const listenerMethods = (): Readonly<Record<string, unknown>> => ({
  on,
  addListener: on,
  removeListener,
  off: removeListener,
  removeAllListeners,
});
