/**
 * Bind native Node host symbols in-process. On browsers only, Cs patches
 * `AbortSignal.prototype.{addEventListener,removeEventListener}` (own properties) and
 * `Event.prototype.stopImmediatePropagation` so Node's `kResistStopPropagation` and `kWeakHandler`
 * work on host `AbortSignal`s. Only symbol-carrying listeners wrap; rescue is synchronous inside
 * `stopImmediatePropagation`. All structures hold weakly; empty buckets/maps and `{signal}` cleanups
 * are pruned on drop even after the signal is collected. Zero top-level side effects (0 B in main/sw).
 */
import { bindHostEventTargetResistSymbol } from './events/bindings.ts';
import { bindNodeEventTargetSymbols } from './node-event-target-symbols.ts';
import { type Primordials, type SafeMapLike, primordials } from './primordials/node-primordials.ts';

interface SafeSetLike<T> {
  add(value: T): unknown;
  has(value: T): boolean;
  delete(value: T): boolean;
}
interface SafeWeakSetLike<T extends object> {
  add(value: T): unknown;
  has(value: T): boolean;
  delete(value: T): boolean;
}
interface SafeWeakRefLike<T extends object> {
  deref(): T | undefined;
}
interface SafeFinalizationRegistryLike<T> {
  register(target: object, heldValue: T, unregisterToken?: object): void;
  unregister(unregisterToken: object): boolean;
}
interface PatchPrimordials extends Primordials {
  readonly ArrayPrototypeIndexOf: <T>(self: readonly T[], search: T) => number;
  readonly MapPrototypeGetSize: (self: SafeMapLike<never, never>) => number;
  readonly SafeFinalizationRegistry: new <T>(
    cleanupCallback: (heldValue: T) => void,
  ) => SafeFinalizationRegistryLike<T>;
  readonly SafeSet: new <T>() => SafeSetLike<T>;
  readonly SafeWeakRef: new <T extends object>(target: T) => SafeWeakRefLike<T>;
  readonly SafeWeakSet: new <T extends object>() => SafeWeakSetLike<T>;
  readonly SetPrototypeGetSize: (self: SafeSetLike<never>) => number;
}

type Fn = (...args: never[]) => unknown;
type Listener = ((this: unknown, event: Event) => unknown) | { handleEvent?: unknown };
interface Entry {
  readonly target: EventTarget;
  readonly type: string;
  readonly capture: boolean;
  readonly once: boolean;
  readonly resist: boolean;
  signal: SafeWeakRefLike<AbortSignal> | undefined;
  readonly seq: number;
  readonly ref: Listener | SafeWeakRefLike<object>;
  readonly weak: boolean;
  removed: boolean;
  wrapper: (this: unknown, event: Event) => void;
  cleanup: (() => void) | undefined;
  readonly manyOwner: SafeWeakRefLike<object> | undefined;
}
interface DispatchState {
  readonly ran: SafeWeakSetLike<Entry>;
  stopped: boolean;
  readonly start: number;
}
export interface AbortSignalPatch {
  readonly kResistStopPropagation: symbol;
  readonly kWeakHandler: symbol;
}

const P = (): PatchPrimordials => primordials as unknown as PatchPrimordials;
const apply = (fn: Fn, self: unknown, args: ArrayLike<unknown>): unknown =>
  P().ReflectApply(fn, self, args);

function captureHost() {
  const g = globalThis;
  if (g.AbortSignal === undefined || g.EventTarget === undefined || g.Event === undefined)
    throw new (P().Error)('abort-signal-patch: realm lacks AbortSignal, EventTarget, or Event');
  const ASP = g.AbortSignal.prototype;
  const ETP = g.EventTarget.prototype;
  const EP = g.Event.prototype;
  const get = (proto: object, key: string) =>
    P().ObjectGetOwnPropertyDescriptor(proto, key)?.get as Fn;
  return {
    g,
    ASP,
    ETP,
    EP,
    Target: g.EventTarget,
    Controller: g.AbortController,
    abort: g.AbortController.prototype.abort as Fn,
    symbols: Object.getOwnPropertySymbols,
    nativeAdd: ETP.addEventListener as Fn,
    nativeRemove: ETP.removeEventListener as Fn,
    nativeStop: EP.stopImmediatePropagation as Fn,
    currentTarget: get(EP, 'currentTarget'),
    eventPhase: get(EP, 'eventPhase'),
    cancelBubble: get(EP, 'cancelBubble'),
    eventType: get(EP, 'type'),
    signalAborted: get(ASP, 'aborted'),
    report: g.reportError as Fn | undefined,
  };
}

let installed: AbortSignalPatch | undefined;

// Node 24 installs a resisting, weak cleanup through the supplied signal's own method
// (internal/event_target). Blink handles cancellation internally, without a JS call.
function nativeKeys(h: ReturnType<typeof captureHost>): AbortSignalPatch | undefined {
  const p = P();
  const target = new h.Target();
  const controller = new h.Controller();
  const signal = controller.signal;
  let keys: AbortSignalPatch | undefined;
  p.ObjectDefineProperty(signal, 'addEventListener', {
    value(type: string, listener: Listener, options: Record<symbol, unknown>) {
      const names = h.symbols(options);
      let resist: symbol | undefined;
      let weak: symbol | undefined;
      for (let i = 0; i < names.length; i++) {
        const key = names[i] as symbol;
        if (options[key] === true) resist = key;
        if (options[key] === target) weak = key;
      }
      if (keys || type !== 'abort' || names.length !== 2 || !resist || !weak)
        throw new p.Error('abort-signal-patch: unrecognized host cleanup options');
      keys = { kResistStopPropagation: resist, kWeakHandler: weak };
      apply(h.nativeAdd, signal, [type, listener, options]);
    },
  });
  apply(h.nativeAdd, target, ['x', () => {}, { __proto__: null, signal }]);
  if (keys !== undefined) {
    let delivered = false;
    apply(h.nativeAdd, signal, ['abort', (event: Event) => apply(h.nativeStop, event, [])]);
    apply(h.nativeAdd, signal, [
      'abort',
      () => {
        delivered = true;
      },
      { __proto__: null, [keys.kResistStopPropagation]: true },
    ]);
    apply(h.abort, controller, []);
    if (!delivered) throw new p.Error('abort-signal-patch: host ignores resist symbol');
  }
  return keys;
}

export function installAbortSignalPatch(): AbortSignalPatch {
  if (installed !== undefined) return installed;
  const h = captureHost();
  const native = nativeKeys(h);
  if (native === undefined) {
    if (h.report === undefined) throw new (P().Error)('abort-signal-patch: host lacks reportError');
    return installBrowserAbortSignalPatch();
  }
  bindHostEventTargetResistSymbol(native.kResistStopPropagation);
  bindNodeEventTargetSymbols(native);
  installed = native;
  return installed;
}

/** Browser implementation, also exercised directly under Node's forced GC. */
export function installBrowserAbortSignalPatch(): AbortSignalPatch {
  if (installed !== undefined) return installed;
  const h = captureHost();
  const p = P();
  const resist = p.Symbol('kResistStopPropagation');
  const weak = p.Symbol('kWeak');
  const weakMany = p.Symbol('weakMany');
  const registry = new p.SafeWeakMap<EventTarget, SafeMapLike<string, Entry[]>>();
  const states = new p.SafeWeakMap<Event, DispatchState>();
  const owners = new p.SafeWeakMap<object, unknown>();
  const manyOwners = new p.SafeWeakMap<object, SafeSetLike<unknown>>();
  let seq = 0;

  const finalizer = new p.SafeFinalizationRegistry<{
    readonly t: SafeWeakRefLike<EventTarget>;
    readonly e: SafeWeakRefLike<Entry>;
  }>((held) => {
    const target = held.t.deref();
    const entry = held.e.deref();
    if (target !== undefined && entry !== undefined) drop(entry, target);
  });
  const fresh = (event: Event): DispatchState => {
    const s: DispatchState = { ran: new p.SafeWeakSet<Entry>(), stopped: false, start: seq };
    states.set(event, s);
    return s;
  };
  // Even a captured push runs inherited index setters on an empty slot.
  const append = (entries: Entry[], value: Entry): void => {
    p.ObjectDefineProperty(entries, entries.length, {
      __proto__: null,
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    } as PropertyDescriptor);
  };
  const list = (target: EventTarget, type: string, create: boolean): Entry[] | undefined => {
    let byType = registry.get(target);
    if (byType === undefined) {
      if (!create) return undefined;
      byType = new p.SafeMap<string, Entry[]>();
      registry.set(target, byType);
    }
    let entries = byType.get(type);
    if (entries === undefined && create) {
      entries = [];
      byType.set(type, entries);
    }
    return entries;
  };
  const deref = (e: Entry): Listener | undefined =>
    e.weak
      ? ((e.ref as SafeWeakRefLike<object>).deref() as Listener | undefined)
      : (e.ref as Listener);
  const live = (e: Entry): boolean => {
    if (e.removed) return false;
    const sig = e.signal?.deref();
    return sig === undefined || !p.Boolean(apply(h.signalAborted, sig, []));
  };
  const findEntry = (
    entries: Entry[] | undefined,
    cb: unknown,
    capture: boolean,
  ): Entry | undefined => {
    if (entries === undefined) return undefined;
    for (let i = 0; i < entries.length; i++) {
      const x = entries[i] as Entry;
      if (live(x) && deref(x) === cb && x.capture === capture) return x;
    }
    return undefined;
  };
  const unlinkMany = (owner: object, cb: unknown): void => {
    const held = manyOwners.get(owner);
    if (held === undefined) return;
    held.delete(cb);
    if (p.SetPrototypeGetSize(held as SafeSetLike<never>) === 0) manyOwners.delete(owner);
  };
  function drop(e: Entry, target: EventTarget): void {
    if (e.removed) return;
    e.removed = true;
    const byType = registry.get(target);
    const entries = byType?.get(e.type);
    if (byType !== undefined && entries !== undefined) {
      const i = p.ArrayPrototypeIndexOf(entries, e);
      // Even captured splice consults the guest's Array species.
      if (i >= 0) {
        for (let j = i + 1; j < entries.length; j++) entries[j - 1] = entries[j] as Entry;
        entries.length--;
      }
      if (entries.length === 0) {
        byType.delete(e.type);
        if (p.MapPrototypeGetSize(byType as SafeMapLike<never, never>) === 0)
          registry.delete(target);
      }
    }
    apply(h.nativeRemove, target, [e.type, e.wrapper, { __proto__: null, capture: e.capture }]);
    if (e.weak) finalizer.unregister(e);
    const ownerOf = e.manyOwner?.deref();
    if (ownerOf !== undefined) {
      const cb = deref(e);
      if (cb !== undefined) unlinkMany(ownerOf, cb);
    }
    const cleanup = e.cleanup;
    e.cleanup = undefined;
    if (cleanup !== undefined) {
      unlinkMany(target, cleanup);
      const signalOf = e.signal?.deref();
      if (signalOf !== undefined) apply(patched.removeEventListener, signalOf, ['abort', cleanup]);
    }
  }
  const report = (error: unknown): void => {
    if (h.report === undefined) throw error;
    apply(h.report, h.g, [error]);
  };
  // Node wraps ordinary listener objects in an async callback before addCatch.
  const invokeObject = async (cb: { handleEvent?: unknown }, event: Event): Promise<void> => {
    if (cb.handleEvent) await apply(cb.handleEvent as Fn, cb, [event]);
  };
  const invoke = (e: Entry, self: unknown, event: Event): void => {
    const cb = deref(e);
    if (cb === undefined) return;
    const result =
      typeof cb === 'function' || e.weak ? apply(cb as Fn, self, [event]) : invokeObject(cb, event);
    if (result == null) return;
    // internal/event_target.addCatch reads then once. The browser reports on its error channel.
    const then = (result as { then?: unknown }).then;
    if (typeof then === 'function') apply(then as Fn, result, [undefined, report]);
  };
  const runRescue = (event: Event, self: unknown, state: DispatchState): void => {
    const target = apply(h.currentTarget, event, []) as EventTarget | null;
    const entries = target
      ? list(target, apply(h.eventType, event, []) as string, false)
      : undefined;
    if (entries === undefined) return;
    const todo: Entry[] = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i] as Entry;
      if (e.resist && live(e) && !state.ran.has(e) && e.seq <= state.start) append(todo, e);
    }
    for (let i = 0; i < todo.length; i++) {
      const r = todo[i] as Entry;
      if (!live(r)) continue;
      state.ran.add(r);
      if (r.once) drop(r, r.target);
      try {
        invoke(r, self, event);
      } catch (error) {
        report(error);
      }
    }
  };
  const makeWrapper = (e: Entry) =>
    function (this: unknown, event: Event): void {
      if (!live(e)) return;
      let state = states.get(event);
      if (
        state === undefined ||
        state.ran.has(e) ||
        (state.stopped && !p.Boolean(apply(h.cancelBubble, event, [])))
      )
        state = fresh(event);
      state.ran.add(e);
      if (e.once) drop(e, e.target);
      invoke(e, this, event);
    };

  const patched = {
    addEventListener(this: EventTarget, type: unknown, listener: unknown): unknown {
      const self = (this ?? h.g) as EventTarget;
      // biome-ignore lint/style/noArguments: exact arguments forwarded to native addEventListener.
      const args = arguments;
      const options = args[2] as unknown;
      const isObj =
        options !== null && (typeof options === 'object' || typeof options === 'function');
      const o = isObj ? (options as Record<string | symbol, unknown>) : undefined;
      if (
        o === undefined ||
        !(o[resist] || o[weak] || o[weakMany]) ||
        listener == null ||
        args.length < 2 ||
        typeof type === 'symbol' ||
        (typeof listener !== 'function' && typeof listener !== 'object')
      )
        return apply(h.nativeAdd, self, args);
      const capture = p.Boolean(o.capture);
      const once = p.Boolean(o.once);
      const passive = o.passive;
      const signal = o.signal;
      const t = typeof type === 'string' ? type : p.String(type);
      if (findEntry(list(self, t, false), listener, capture) !== undefined) return;
      const many = o[weakMany];
      const owner = many ?? o[weak];
      const isWeak = owner !== undefined && owner !== null && typeof owner === 'object';
      const e: Entry = {
        target: self,
        type: t,
        capture,
        once,
        resist: p.Boolean(o[resist]),
        signal: undefined,
        seq: ++seq,
        ref: isWeak ? new p.SafeWeakRef(listener as object) : (listener as Listener),
        weak: isWeak,
        removed: false,
        wrapper: () => {},
        cleanup: undefined,
        manyOwner: many !== undefined && isWeak ? new p.SafeWeakRef(owner as object) : undefined,
      };
      e.wrapper = makeWrapper(e);
      const nativeOptions = { __proto__: null, capture, once } as AddEventListenerOptions;
      if (passive !== undefined) nativeOptions.passive = passive as boolean;
      if (signal !== undefined) nativeOptions.signal = signal as AbortSignal;
      apply(h.nativeAdd, self, [t, e.wrapper, nativeOptions]);
      if (signal !== undefined) {
        if (p.Boolean(apply(h.signalAborted, signal as AbortSignal, []))) return;
        e.signal = new p.SafeWeakRef(signal as AbortSignal);
      }
      const bucket = list(self, t, true);
      if (bucket !== undefined) append(bucket, e);
      if (signal !== undefined) {
        const entryRef = new p.SafeWeakRef(e);
        const targetRef = new p.SafeWeakRef(self);
        e.cleanup = () => {
          const entry = entryRef.deref();
          const target = targetRef.deref();
          if (entry !== undefined && target !== undefined) drop(entry, target);
        };
        apply(patched.addEventListener, signal, [
          'abort',
          e.cleanup,
          { __proto__: null, once: true, [resist]: true, [weakMany]: self },
        ]);
      }
      if (isWeak) {
        if (many !== undefined) {
          let held = manyOwners.get(owner as object);
          if (held === undefined) {
            held = new p.SafeSet<unknown>();
            manyOwners.set(owner as object, held);
          }
          held.add(listener);
        } else owners.set(owner as object, listener);
        finalizer.register(
          listener as object,
          { t: new p.SafeWeakRef(self), e: new p.SafeWeakRef(e) },
          e,
        );
      }
    },
    removeEventListener(this: EventTarget, type: unknown, listener: unknown): unknown {
      const self = (this ?? h.g) as EventTarget;
      // biome-ignore lint/style/noArguments: exact arguments forwarded to native removeEventListener.
      const args = arguments;
      if (args.length < 2 || typeof type === 'symbol' || !registry.get(self))
        return apply(h.nativeRemove, self, args);
      const t = typeof type === 'string' ? type : p.String(type);
      const options = args[2] as unknown;
      const capture =
        options !== null && (typeof options === 'object' || typeof options === 'function')
          ? p.Boolean((options as Record<string, unknown>).capture)
          : p.Boolean(options);
      const found =
        listener == null ? undefined : findEntry(list(self, t, false), listener, capture);
      if (found === undefined)
        return apply(h.nativeRemove, self, [t, listener, { __proto__: null, capture }]);
      drop(found, self);
    },
  };
  const stop = {
    stopImmediatePropagation(this: Event): void {
      const wasStopped = p.Boolean(apply(h.cancelBubble, this, []));
      apply(h.nativeStop, this, []);
      if (apply(h.eventPhase, this, []) === 0) return;
      let state = states.get(this);
      if (state === undefined || (state.stopped && !wasStopped)) state = fresh(this);
      if (state.stopped) return;
      state.stopped = true;
      runRescue(this, apply(h.currentTarget, this, []), state);
    },
  };
  const defineOn = (proto: object, from: object, key: string, value: unknown): void => {
    const d = p.ObjectGetOwnPropertyDescriptor(from, key);
    p.ObjectDefineProperty(proto, key, {
      value,
      writable: d?.writable ?? true,
      enumerable: d?.enumerable ?? true,
      configurable: d?.configurable ?? true,
    });
  };
  bindHostEventTargetResistSymbol(resist);
  defineOn(h.ASP, h.ETP, 'addEventListener', patched.addEventListener);
  defineOn(h.ASP, h.ETP, 'removeEventListener', patched.removeEventListener);
  defineOn(h.EP, h.EP, 'stopImmediatePropagation', stop.stopImmediatePropagation);
  bindNodeEventTargetSymbols({ kResistStopPropagation: resist, kWeakHandler: weak });
  installed = { kResistStopPropagation: resist, kWeakHandler: weak };
  return installed;
}
