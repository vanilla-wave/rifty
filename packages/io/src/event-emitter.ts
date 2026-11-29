/**
 * `node:events` is Node v24.16.0's `lib/events.js`, generated unedited (`events/generated/`,
 * bindings `events/bindings.ts`; backlog runtime-js/events-static-surface). This file types it for
 * rifty's TS consumers and holds rifty's two internal helpers over Node's store (`_events`,
 * `_eventsCount`): no-COI invocation retirement and silent teardown — both rifty actions with no
 * Node counterpart, so they emit no `'removeListener'`.
 */
import { nodeEventsModule } from './events/bindings.ts';

type Listener = (...args: unknown[]) => void;

interface EventEmitterInstance {
  addListener(event: string | symbol, listener: Listener): this;
  on(event: string | symbol, listener: Listener): this;
  prependListener(event: string | symbol, listener: Listener): this;
  once(event: string | symbol, listener: Listener): this;
  prependOnceListener(event: string | symbol, listener: Listener): this;
  removeListener(event: string | symbol, listener: Listener): this;
  off(event: string | symbol, listener: Listener): this;
  removeAllListeners(event?: string | symbol): this;
  emit(event: string | symbol, ...args: unknown[]): boolean;
  listenerCount(event: string | symbol, listener?: Listener): number;
  listeners(event: string | symbol): Listener[];
  rawListeners(event: string | symbol): Listener[];
  eventNames(): (string | symbol)[];
  setMaxListeners(n: number): this;
  getMaxListeners(): number;
}

interface EventEmitterConstructor {
  new (options?: { captureRejections?: boolean }): EventEmitterInstance;
  (this: EventEmitterInstance, options?: { captureRejections?: boolean }): void;
  readonly prototype: EventEmitterInstance;
  defaultMaxListeners: number;
  captureRejections: boolean;
  readonly captureRejectionSymbol: symbol;
  readonly errorMonitor: symbol;
  readonly kMaxEventTargetListeners: symbol;
  readonly kMaxEventTargetListenersWarned: symbol;
  readonly EventEmitter: EventEmitterConstructor;
  once(
    emitter: unknown,
    name: string | symbol,
    options?: { signal?: AbortSignal },
  ): Promise<unknown[]>;
  on(emitter: unknown, name: string | symbol, options?: object): AsyncIterableIterator<unknown[]>;
  /** Node's `Disposable` (`[Symbol.dispose]()`); typed without the `esnext.disposable` lib a consumer may lack. */
  addAbortListener(signal: AbortSignal, listener: (event: Event) => void): object;
  getEventListeners(emitter: unknown, name: string | symbol): Listener[];
  getMaxListeners(emitter: unknown): number;
  setMaxListeners(n?: number, ...targets: unknown[]): void;
  listenerCount(emitter: unknown, name: string | symbol): number;
}

/**
 * Node's `require('events')`: the `EventEmitter` function with its statics. Bound under another
 * local name: a bundle's top-level `EventEmitter` would make the bundler rename Node's own
 * `function EventEmitter` (`String(EventEmitter)` would read `function EventEmitter2`).
 */
const NodeEventEmitter = /* @__PURE__ */ nodeEventsModule('events') as EventEmitterConstructor;
/** An emitter instance (the type of `EventEmitter`, merged with the value under one local name). */
type NodeEventEmitter = EventEmitterInstance;
export { NodeEventEmitter as EventEmitter };

/** Node's `kEnhanceStackBeforeInspector` (generated `internal/errors`), read by the fatal report. */
export const kEnhanceStackBeforeInspector: symbol = /* @__PURE__ */ enhanceSymbol();
function enhanceSymbol(): symbol {
  return (nodeEventsModule('internal/errors') as { kEnhanceStackBeforeInspector: symbol })
    .kEnhanceStackBeforeInspector;
}

type Store = Record<string | symbol, Listener | Listener[] | undefined>;
interface Stored {
  _events?: Store;
  _eventsCount?: number;
}

/** A listener array as Node's `cloneEventListenerArray` copies one: its symbol slots reset, `warned` kept. */
function listenerArray(from: Listener[], listeners: Listener[]): Listener[] {
  const copy = listeners.slice() as Listener[] & Record<string | symbol, unknown>;
  for (const key of Object.getOwnPropertySymbols(from)) copy[key] = 0;
  if ((from as unknown as { warned?: boolean }).warned) copy.warned = true;
  return copy;
}

/**
 * Retire a drained invocation's listeners without invoking guest meta-events. Pre-existing
 * listeners survive only while still registered; fired once handlers and explicit removals are
 * never resurrected. Listener storage stays with its owner.
 */
export function captureEventEmitterListenerScope(emitter: EventEmitterInstance): () => void {
  const state = emitter as unknown as Stored;
  const original = new Map<string | symbol, Listener[]>();
  const events = state._events;
  if (events !== undefined)
    for (const key of Reflect.ownKeys(events)) {
      const entry = events[key];
      if (entry !== undefined)
        original.set(key, typeof entry === 'function' ? [entry] : entry.slice());
    }
  return () => {
    const current = state._events;
    if (current === undefined) return;
    for (const key of Reflect.ownKeys(current)) {
      const entry = current[key];
      if (entry === undefined) continue;
      const listeners = typeof entry === 'function' ? [entry] : entry;
      const remaining = original.get(key)?.slice() ?? [];
      const survivors = listeners.filter((listener) => {
        const index = remaining.indexOf(listener);
        if (index === -1) return false;
        remaining.splice(index, 1);
        return true;
      });
      if (survivors.length === listeners.length) continue;
      if (survivors.length === 0) {
        delete current[key];
        state._eventsCount = (state._eventsCount ?? 1) - 1;
      } else if (survivors.length === 1) current[key] = survivors[0];
      else current[key] = listenerArray(listeners, survivors);
    }
  };
}

/**
 * Drop every listener as Node's `removeAllListeners()` does when nothing listens for
 * `'removeListener'` — always silent: rifty's teardown of a retired handle is not a guest removal.
 */
export function retireEventEmitterListeners(emitter: EventEmitterInstance): void {
  const state = emitter as unknown as Stored;
  if (state._events === undefined) return;
  state._events = { __proto__: null } as unknown as Store;
  state._eventsCount = 0;
  // Node's `this[kShapeMode] = false` (events.js `removeAllListeners`).
  (emitter as unknown as Record<symbol, boolean>)[shapeMode()] = false;
}

let kShapeMode: symbol | undefined;
/**
 * Node's module-local `kShapeMode`, by identity: the one own symbol `init` gives a fresh emitter of
 * ours (a guest's own `Symbol('shapeMode')` on its emitter is never it).
 */
function shapeMode(): symbol {
  if (kShapeMode !== undefined) return kShapeMode;
  const found = Object.getOwnPropertySymbols(new NodeEventEmitter()).filter(
    (key) => key.description === 'shapeMode',
  );
  if (found.length !== 1) throw new Error('node-events: no kShapeMode on a fresh emitter');
  kShapeMode = found[0] as symbol;
  return kShapeMode;
}

export default NodeEventEmitter;
