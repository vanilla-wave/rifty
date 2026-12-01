/**
 * PROBE, variant (C): the guest realm's `EventTarget.prototype.addEventListener` understands Node's
 * `kResistStopPropagation` and `kWeakHandler` (the symbols this module hands the stream core).
 *
 * A host `EventTarget` stops calling listeners once one calls `stopImmediatePropagation()`, and
 * nothing in `addEventListener` alone can see that call or the end of the stopping listener. So
 * resisting needs two more patch points (`removeEventListener`, `Event.prototype.stopImmediatePropagation`):
 * - `full`: every listener added in the realm is a wrapper; after the listener that stopped returns,
 *   the wrapper runs the resisting listeners after it on that target, in dispatch order (Node's order).
 * - `lite`: only listeners that carry a symbol are wrappers; the patched `stopImmediatePropagation`
 *   runs the resisting listeners not yet called at once, before the rest of the stopping listener.
 * - scope `AbortSignal` (variant Cs): `lite`, the two listener methods patched on
 *   `AbortSignal.prototype` only (own properties there); other targets' listener calls stay native,
 *   `Event.prototype.stopImmediatePropagation` is patched realm-wide as in the other shapes.
 * Weak: the wrapper holds the listener through a `WeakRef`, the owner (`kWeakHandler`'s value) holds
 * one listener (Node's `objectToWeakListenerMap.set`: the last one), a `FinalizationRegistry` removes
 * the host listener; nothing the registry holds keeps a target alive.
 * Retention contract: nothing the patch holds outlives what the host holds for the same
 * registration — the registry is keyed by target (WeakMap), per-dispatch state holds entries
 * weakly, an entry holds its `signal` weakly, owners and the FinalizationRegistry hold weakly
 * (`life.cjs` measures it).
 * Throwaway code (README): never in `packages/`.
 */
type Listener = ((this: unknown, event: Event) => unknown) | { handleEvent?: unknown };
interface Entry {
  readonly target: EventTarget;
  readonly type: string;
  readonly capture: boolean;
  readonly once: boolean;
  readonly resist: boolean;
  /** Weakly: a registration does not keep its signal (Node's does not). */
  readonly signal: WeakRef<AbortSignal> | undefined;
  readonly seq: number;
  /** The listener, or a WeakRef to it (weak entries). */
  readonly ref: Listener | WeakRef<object>;
  readonly weak: boolean;
  removed: boolean;
  wrapper: (this: unknown, event: Event) => void;
  /** Its `abort` listener on `signal` that drops it (removed with it). */
  cleanup: (() => void) | undefined;
  /** A `weakMany` entry's owner (weakly): the owner's list loses the listener when it is dropped. */
  manyOwner: WeakRef<object> | undefined;
}
export interface CPatch {
  readonly resist: symbol;
  readonly weak: symbol;
  readonly mode: 'full' | 'lite';
  readonly scope: 'EventTarget' | 'AbortSignal';
}

const apply = Reflect.apply;
const defineProperty = Object.defineProperty;
const getDescriptor = Object.getOwnPropertyDescriptor;

export function installCPatch(
  mode: 'full' | 'lite',
  scope: 'EventTarget' | 'AbortSignal' = 'EventTarget',
): CPatch {
  const ETP = EventTarget.prototype;
  const EP = Event.prototype;
  const nativeAdd = ETP.addEventListener;
  const nativeRemove = ETP.removeEventListener;
  const nativeStop = EP.stopImmediatePropagation;
  const currentTarget = getDescriptor(EP, 'currentTarget')?.get as (this: Event) => EventTarget;
  const eventPhase = getDescriptor(EP, 'eventPhase')?.get as (this: Event) => number;
  const signalAborted = getDescriptor(AbortSignal.prototype, 'aborted')?.get as (
    this: AbortSignal,
  ) => boolean;
  const report = globalThis.reportError;
  const resist = Symbol('kResistStopPropagation');
  const weak = Symbol('kWeak');
  /** Internal: weak on an owner that keeps every such listener (the `{signal}` cleanups). */
  const weakMany = Symbol('weakMany');

  const registry = new WeakMap<EventTarget, Map<string, Entry[]>>();
  /**
   * Per event, for its current dispatch: the entries called, the entry during which it was stopped
   * (`undefined`: not stopped), the sequence number when the dispatch was first seen (listeners added
   * later are not called). A new dispatch of the same Event resets it (`state`).
   */
  interface State {
    /** Weakly: a saved Event does not keep the listeners it reached. */
    ran: WeakSet<Entry>;
    stoppedBy: WeakRef<Entry> | null | undefined;
    start: number;
  }
  const states = new WeakMap<Event, State>();
  const cancelBubble = getDescriptor(EP, 'cancelBubble')?.get as (this: Event) => boolean;
  const fresh = (event: Event): State => {
    const s: State = { ran: new WeakSet(), stoppedBy: undefined, start: seq };
    states.set(event, s);
    return s;
  };
  const owners = new WeakMap<object, unknown>();
  const manyOwners = new WeakMap<object, unknown[]>();
  /** Wrappers running, innermost last, with the event each runs for (nested dispatches). */
  const stack: { e: Entry; event: Event }[] = [];
  let seq = 0;
  const finalizer = new FinalizationRegistry<{ t: WeakRef<EventTarget>; e: WeakRef<Entry> }>(
    ({ t, e }) => {
      const target = t.deref();
      const entry = e.deref();
      if (target !== undefined && entry !== undefined) drop(entry, target);
    },
  );

  const list = (target: EventTarget, type: string, create: boolean): Entry[] | undefined => {
    let byType = registry.get(target);
    if (byType === undefined) {
      if (!create) return undefined;
      byType = new Map();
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
    e.weak ? ((e.ref as WeakRef<object>).deref() as Listener | undefined) : (e.ref as Listener);
  const live = (e: Entry): boolean =>
    !e.removed && !(e.signal?.deref() !== undefined && apply(signalAborted, e.signal.deref(), []));
  function drop(e: Entry, target: EventTarget): void {
    if (e.removed) return;
    e.removed = true;
    const entries = list(target, e.type, false);
    const i = entries?.indexOf(e) ?? -1;
    if (i >= 0) entries?.splice(i, 1);
    apply(nativeRemove, target, [e.type, e.wrapper, e.capture]);
    if (e.weak) finalizer.unregister(e);
    const ownerOf = e.manyOwner?.deref();
    if (ownerOf !== undefined) {
      const held = manyOwners.get(ownerOf);
      const cb = deref(e);
      const k = held === undefined || cb === undefined ? -1 : held.indexOf(cb);
      if (k >= 0) held?.splice(k, 1);
    }
    const cleanup = e.cleanup;
    e.cleanup = undefined;
    const signalOf = e.signal?.deref();
    if (cleanup !== undefined && signalOf !== undefined)
      apply(patched.removeEventListener, signalOf, ['abort', cleanup]);
  }
  const invoke = (e: Entry, self: unknown, event: Event): void => {
    const cb = deref(e);
    if (cb === undefined) return;
    if (typeof cb === 'function') apply(cb, self, [event]);
    else {
      const h = (cb as { handleEvent?: unknown }).handleEvent;
      if (typeof h !== 'function')
        throw new TypeError("The 'handleEvent' property is not callable");
      apply(h, cb, [event]);
    }
  };
  /**
   * Resisting entries on the event's current target not yet called, in registration order (Chromium's
   * at-target order on a standalone target, measured: `et.cjs`; Node's order).
   */
  const pending = (event: Event, state: State): Entry[] => {
    const target = apply(currentTarget, event, []);
    const entries = target ? list(target, event.type, false) : undefined;
    if (entries === undefined) return [];
    return entries.filter((e) => e.resist && live(e) && !state.ran.has(e) && e.seq <= state.start);
  };
  const runRescue = (event: Event, self: unknown, state: State): void => {
    for (const r of pending(event, state)) {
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
      // This entry already ran for this Event, or (DOM nodes) its stop flag was cleared: a new dispatch.
      if (
        state === undefined ||
        state.ran.has(e) ||
        (state.stoppedBy !== undefined && !apply(cancelBubble, event, []))
      )
        state = fresh(event);
      state.ran.add(e);
      if (e.once) drop(e, e.target);
      stack.push({ e, event });
      try {
        invoke(e, this, event);
      } finally {
        stack.pop();
        if (mode === 'full' && state.stoppedBy?.deref() === e) runRescue(event, this, state);
      }
    };

  const patched = {
    addEventListener(this: EventTarget, type: unknown, listener: unknown): unknown {
      // A bare or destructured call on the global: the host uses the global object.
      const self = (this ?? globalThis) as EventTarget;
      // biome-ignore lint/style/noArguments: the exact list, as the native call sees it.
      const args = arguments;
      const options = args[2] as unknown;
      // WebIDL: a function is an options dictionary too (not `capture: true`).
      const isObj =
        options !== null && (typeof options === 'object' || typeof options === 'function');
      const hasSymbol =
        isObj &&
        ((options as Record<symbol, unknown>)[resist] ||
          (options as Record<symbol, unknown>)[weak] ||
          (options as Record<symbol, unknown>)[weakMany]);
      if ((mode === 'lite' && !hasSymbol) || listener == null || args.length < 2)
        return apply(nativeAdd, self, args);
      if (typeof listener !== 'function' && typeof listener !== 'object')
        return apply(nativeAdd, self, args);
      // Read each option once, in the DOM's order; the host gets a fresh object (no second getter call).
      let capture = false;
      let once = false;
      let passive: unknown;
      let signal: unknown;
      if (isObj) {
        const o = options as Record<string, unknown>;
        capture = Boolean(o.capture);
        once = Boolean(o.once);
        passive = o.passive;
        signal = o.signal;
      } else capture = Boolean(options);
      const t = typeof type === 'symbol' ? (type as unknown as string) : `${type}`;
      const entries = list(self, typeof t === 'string' ? t : '', false);
      if (entries?.some((e) => live(e) && deref(e) === listener && e.capture === capture)) return;
      const many = isObj ? (options as Record<symbol, unknown>)[weakMany] : undefined;
      const owner = many ?? (isObj ? (options as Record<symbol, unknown>)[weak] : undefined);
      const isWeak = owner !== undefined && owner !== null && typeof owner === 'object';
      const e: Entry = {
        target: self,
        type: t,
        capture,
        once,
        resist: isObj && Boolean((options as Record<symbol, unknown>)[resist]),
        signal: signal === undefined ? undefined : new WeakRef(signal as AbortSignal),
        seq: ++seq,
        ref: isWeak ? new WeakRef(listener as object) : (listener as Listener),
        weak: isWeak,
        removed: false,
        wrapper: () => {},
        cleanup: undefined,
        manyOwner: many !== undefined && isWeak ? new WeakRef(owner as object) : undefined,
      };
      e.wrapper = makeWrapper(e);
      const nativeOptions: AddEventListenerOptions = { capture, once };
      if (passive !== undefined) nativeOptions.passive = passive as boolean;
      if (signal !== undefined) nativeOptions.signal = signal as AbortSignal;
      apply(nativeAdd, self, [t, e.wrapper, nativeOptions]);
      if (signal !== undefined && apply(signalAborted, signal as AbortSignal, [])) return;
      list(self, t, true)?.push(e);
      // The host drops the wrapper when `signal` aborts; the registry follows, resisting a guest stop.
      // Weak on the target, as Node's own `{signal}` listener: a dropped target leaves no cleanup.
      if (signal !== undefined) {
        e.cleanup = () => drop(e, e.target);
        apply(patched.addEventListener, signal, [
          'abort',
          e.cleanup,
          { once: true, [resist]: true, [weakMany]: self },
        ]);
      }
      if (isWeak) {
        if (many !== undefined) {
          const held = manyOwners.get(owner as object);
          if (held === undefined) manyOwners.set(owner as object, [listener]);
          else held.push(listener);
        } else owners.set(owner as object, listener);
        finalizer.register(listener as object, { t: new WeakRef(self), e: new WeakRef(e) }, e);
      }
    },
    removeEventListener(this: EventTarget, type: unknown, listener: unknown): unknown {
      const self = (this ?? globalThis) as EventTarget;
      // biome-ignore lint/style/noArguments: the exact list, as the native call sees it.
      const args = arguments;
      const options = args[2] as unknown;
      if (args.length < 2) return apply(nativeRemove, self, args);
      // `capture` read once; the host gets the boolean.
      const capture =
        options !== null && (typeof options === 'object' || typeof options === 'function')
          ? Boolean((options as Record<string, unknown>).capture)
          : Boolean(options);
      const entries =
        typeof type === 'symbol' || listener == null ? undefined : list(self, `${type}`, false);
      const e = entries?.find((x) => live(x) && deref(x) === listener && x.capture === capture);
      if (e === undefined) return apply(nativeRemove, self, [type, listener, capture]);
      drop(e, self);
    },
  };
  const stop = {
    stopImmediatePropagation(this: Event): void {
      const wasStopped = apply(cancelBubble, this, []);
      apply(nativeStop, this, []);
      if (apply(eventPhase, this, []) === 0) return;
      let state = states.get(this);
      // Stopped in an earlier dispatch of this Event and the flag cleared since (DOM nodes): new one.
      if (state === undefined || (state.stoppedBy !== undefined && !wasStopped))
        state = fresh(this);
      if (state.stoppedBy !== undefined) return;
      let by: Entry | null = null;
      for (let i = stack.length - 1; i >= 0; i--)
        if (stack[i]?.event === this) {
          by = (stack[i] as { e: Entry }).e;
          break;
        }
      state.stoppedBy = by === null ? null : new WeakRef(by);
      // A stopping listener the patch did not wrap (lite, or added before the patch): rescue now.
      if (mode === 'lite' || by === null) runRescue(this, apply(currentTarget, this, []), state);
    },
  };
  const keep = (proto: object, key: string, value: unknown) =>
    defineProperty(proto, key, { ...getDescriptor(proto, key), value });
  const keepOn = (proto: object, from: object, key: string, value: unknown) =>
    defineProperty(proto, key, { ...getDescriptor(from, key), value });
  const at = scope === 'AbortSignal' ? AbortSignal.prototype : ETP;
  keepOn(at, ETP, 'addEventListener', patched.addEventListener);
  keepOn(at, ETP, 'removeEventListener', patched.removeEventListener);
  keep(EP, 'stopImmediatePropagation', stop.stopImmediatePropagation);
  return { resist, weak, mode, scope };
}
