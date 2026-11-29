/**
 * Bindings of Node v24.16.0's generated `events` (`generated/node-events.js`; backlog
 * runtime-js/events-static-surface): what its modules read outside the generated set —
 * `primordials`, `require(id)` of a bound id, `process`. Each repeats Node's binding, not an
 * analogue; an id outside the table throws by name. Nothing else here is hand-written.
 *
 * - `primordials` (`primordials.ts`) and host globals are captured when the set is created, at io
 *   load, before guest code.
 * - `async_hooks`, `buffer`: rifty's modules through the builtin registry, when first read.
 * - `util` (`inspect`, `format`, read by `internal/util/inspect`'s prelude): rifty's, captured by
 *   {@link bindNodeEventsUtil} when runtime-js registers its builtins, before guest code; a guest's
 *   later `util.inspect = …` reaches no message (Node's internal inspect is not the public slot).
 * - `internal/event_target`: Node's own where the realm's `EventTarget` is Node's (the isolate,
 *   {@link bindNodeEventTarget}); elsewhere the host's: `isEventTarget` its brand (so
 *   `setMaxListeners(n, signal)` writes Node's symbol, as Node), `kEvents` a symbol a host target
 *   lacks (`getEventListeners`/`listenerCount` of one then throw where Node reads its list) and
 *   `kResistStopPropagation` a fresh symbol the host ignores — variant A of
 *   runtime-js/stream-core-abort-listeners-host-event-target, the user's open question.
 * - `process`: the active rifty process at call time (ADR-0458), its `nextTick`/`emitWarning` read
 *   live, as Node's events reads its `process`. A realm where runtime-js never registered one runs
 *   no guest code (host-side emitters only): there a warning goes to the host console in Node's
 *   text and `nextTick` to the host microtask queue — never a throw from `addListener`. Same for
 *   `util`: unbound, a host-side message names the value by its constructor.
 */
import { loadBuiltin, readBuiltinUncached } from '../builtin-registry.ts';
import createNodeEvents, { PRIMORDIALS } from './generated/node-events.js';
import { nodePrimordials } from './primordials.ts';

type Fn = (...args: unknown[]) => unknown;
type Mod = Record<string, unknown>;

/** Host intrinsics and globals, captured when the set is created (io load, before guest code). */
interface Host {
  readonly ReflectApply: typeof Reflect.apply;
  readonly isPrototypeOf: (proto: object, value: unknown) => boolean;
  readonly Symbol: SymbolConstructor;
  readonly queueMicrotask: (callback: () => void) => void;
  readonly console: Console;
  readonly warn: Console['warn'];
  readonly EventTarget: { prototype: object } | undefined;
}
let host: Host | undefined;
function captureHost(): Host {
  host ??= {
    ReflectApply: Reflect.apply,
    isPrototypeOf: Function.prototype.call.bind(
      Object.prototype.isPrototypeOf,
    ) as Host['isPrototypeOf'],
    Symbol,
    queueMicrotask: globalThis.queueMicrotask,
    console: globalThis.console,
    warn: globalThis.console.warn,
    EventTarget: (globalThis as { EventTarget?: { prototype: object } }).EventTarget,
  };
  return host;
}
const h = (): Host => host ?? captureHost();

/** A rifty module by bare id through io's builtin registry; one not registered throws by name. */
function rifty(id: string): Mod {
  const m = loadBuiltin(id);
  if (m === null) throw new Error(`node-events: node:${id} is not registered in this realm`);
  return m;
}

/** The active process at call time (ADR-0458: the registry factory, uncached); `null` in a host-side realm. */
const active = (): Mod | null => readBuiltinUncached('process');
/** `process` as Node's events reads it (`nextTick`, `emitWarning`). */
const processBinding = {
  nextTick(callback: Fn, ...args: unknown[]): unknown {
    const p = active();
    if (p !== null) return h().ReflectApply(p.nextTick as Fn, p, [callback, ...args]);
    return h().queueMicrotask(() => h().ReflectApply(callback, undefined, args));
  },
  emitWarning(...args: unknown[]): unknown {
    const p = active();
    if (p !== null) return h().ReflectApply(p.emitWarning as Fn, p, args);
    const warning = args[0] as { name?: unknown; message?: unknown };
    return h().ReflectApply(h().warn, h().console, [
      `${String(warning.name)}: ${String(warning.message)}`,
    ]);
  },
};

let util: { readonly inspect: Fn; readonly format: Fn } | undefined;
/** rifty's `util.inspect`/`format` as Node's internal ones; called before guest code. */
export function bindNodeEventsUtil(u: {
  readonly inspect: unknown;
  readonly format: unknown;
}): void {
  util = { inspect: u.inspect as Fn, format: u.format as Fn };
}
/** A host-side realm's stand-in (no guest runs there): `[Ctor]` as Node's `depth: -1` names an object. */
const hostSide = {
  inspect: (value: unknown): string => {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function'))
      return String(value);
    const name = (value as { constructor?: { name?: unknown } }).constructor?.name;
    return `[${typeof name === 'string' && name !== '' ? name : 'Object'}]`;
  },
  format: (...args: unknown[]): string => args.map(String).join(' '),
};
const boundUtil = (): { readonly inspect: Fn; readonly format: Fn } =>
  util ?? (hostSide as { inspect: Fn; format: Fn });
const utilBinding = {
  inspect: (...args: unknown[]): unknown => h().ReflectApply(boundUtil().inspect, undefined, args),
  format: (...args: unknown[]): unknown => h().ReflectApply(boundUtil().format, undefined, args),
};

interface NodeEventTarget {
  readonly isEventTarget: (value: unknown) => boolean;
  readonly kEvents: symbol;
  readonly kResistStopPropagation: symbol;
}
let eventTarget: NodeEventTarget | undefined;
let eventTargetRead = false;
/**
 * Node's `internal/event_target` where the realm's `EventTarget` is Node's (the isolate guest,
 * ADR-0579), before guest code. After the first read Node's events caches its members: a late bind
 * would leave them stale, so it throws.
 */
export function bindNodeEventTarget(module: NodeEventTarget): void {
  if (eventTargetRead)
    throw new Error('node-events: internal/event_target bound after its first read');
  eventTarget = module;
}
/** A host `EventTarget`: its brand; none of Node's internals (`kEvents`, `kResistStopPropagation`). */
const hostEventTarget = (): NodeEventTarget => ({
  isEventTarget: (value: unknown): boolean =>
    h().EventTarget !== undefined &&
    h().isPrototypeOf((h().EventTarget as { prototype: object }).prototype, value),
  kEvents: h().Symbol('kEvents'),
  kResistStopPropagation: h().Symbol('kResistStopPropagation'),
});

/** `require(id)` of an id outside the generated set (the generator's `BINDINGS`). */
const MODULES: Readonly<Record<string, () => unknown>> = {
  __proto__: null,
  async_hooks: () => rifty('async_hooks'),
  buffer: () => rifty('buffer'),
  'internal/event_target': () => {
    eventTargetRead = true;
    eventTarget ??= hostEventTarget();
    return eventTarget;
  },
  'internal/process/task_queues': () => ({ queueMicrotask: h().queueMicrotask }),
  // rifty never builds a startup snapshot; Node's reads its flag buffer (`0`, not `false`).
  'internal/v8/startup_snapshot': () => ({ namespace: { isBuildingSnapshot: () => 0 } }),
  util: () => utilBinding,
} as unknown as Readonly<Record<string, () => unknown>>;

/** The ids the table binds (held to the generated `BINDINGS` by the bindings test). */
export const boundIds = (): string[] => Object.keys(MODULES).sort();

type Table = Readonly<Record<string, () => unknown>>;
function internalBinding(id: string): never {
  throw new Error(`node-events: no internalBinding ${id}`);
}

/**
 * A fresh generated set over the bindings, `overrides` replacing table entries or `process`
 * (the bindings test's mutants; the realm's one set is {@link nodeEventsModule}'s).
 */
export function createNodeEventsSet(
  overrides: { readonly modules?: Table; readonly process?: object } = {},
): (id: string) => unknown {
  captureHost();
  const table = { ...MODULES, ...overrides.modules } as Table;
  const bind = (id: string): unknown => {
    const make = Object.hasOwn(table, id) ? table[id] : undefined;
    if (make === undefined) throw new Error(`node-events: no binding ${id}`);
    return make();
  };
  return createNodeEvents(
    nodePrimordials(PRIMORDIALS),
    internalBinding,
    bind,
    overrides.process ?? processBinding,
  );
}

let load: ((id: string) => unknown) | undefined;
/** A module of the realm's generated set by Node's id (`events`, `internal/errors`, …); created on first read. */
export function nodeEventsModule(id: string): unknown {
  load ??= createNodeEventsSet();
  return load(id);
}
