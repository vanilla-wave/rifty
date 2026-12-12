/**
 * Bindings of Node v24.16.0's generated `events` (`generated/node-events.js`, ADR-0580): what its
 * modules read outside the generated set. An id outside {@link BINDING_TABLE} throws by name.
 *
 * - `primordials`: this io copy's one object, Node's own `per_context/primordials.js`
 *   (`../primordials/node-primordials.ts`), passed as is.
 * - Each table entry is one of three kinds (the binding mutation runner derives its mutants from
 *   them, `packages/runtime-js/tests/node-events-binding-mutants.test.ts`):
 *   - `captured`: a host value captured when the set is created (io load, before guest code);
 *   - `registry`: rifty's module through io's builtin registry, read when first required (as Node's
 *     lazy `require`);
 *   - `rifty`: hand-written (`process`, `util`, `internal/event_target`), each line below.
 * - `process`: the active rifty process at call time (ADR-0458), its `nextTick`/`emitWarning` read
 *   and called per call with that process as receiver, as Node's events reads its `process`. A
 *   realm where runtime-js never registered one runs no guest code (host-side emitters only): there
 *   a warning goes to the host console in Node's text and `nextTick` to the host microtask queue.
 * - `util` (`inspect`, `format`, read by `internal/util/inspect`'s prelude): rifty's, captured by
 *   {@link bindNodeEventsUtil} when runtime-js registers its builtins, before guest code; a guest's
 *   later `util.inspect = …` reaches no message (Node's internal inspect is not the public slot).
 *   `inspect(value, { depth: -1 })` (the MaxListeners warning's emitter, `ERR_INVALID_ARG_TYPE`'s
 *   object without a constructor name) is {@link emitterName}, not rifty's public inspect.
 *   Unbound (a host-side realm), a message names the value by its constructor.
 * - `internal/event_target`: Node's own where the realm's `EventTarget` is Node's (the isolate,
 *   {@link bindNodeEventTarget}); elsewhere the host's: `isEventTarget` its brand (prototype
 *   ancestry of the captured `EventTarget.prototype`; Node reads `constructor[kIsEventTarget]`),
 *   `kEvents` a symbol a host target lacks (`getEventListeners`/`listenerCount` of one then throw
 *   where Node reads its list), `kResistStopPropagation` the host's symbol once
 *   {@link bindHostEventTargetResistSymbol} binds it (otherwise a fresh ignored symbol).
 */
import { loadBuiltin, readBuiltinUncached } from '../builtin-registry.ts';
import { kIsNodeError } from '../errors.ts';
import { type Primordials, primordials } from '../primordials/node-primordials.ts';
import createNodeEvents from './generated/node-events.js';

type Fn = (...args: unknown[]) => unknown;
type Mod = Record<string, unknown>;

/**
 * The shared primordials, read when called, not at module top: a bundle that never creates the set
 * keeps none (trap io-treeshake-side-effect). Everything below reads intrinsics only through it
 * (`tools/checks/primordials-only.mjs`), but `captureHost`.
 */
const P = (): Primordials => primordials;
const ReflectApply = (
  fn: (...a: never[]) => unknown,
  self: unknown,
  args: ArrayLike<unknown>,
): unknown => P().ReflectApply(fn, self, args);
const fail = (message: string): never => {
  throw new (P().Error)(message);
};

/** Host values outside the primordials, captured when a set is created (io load: before guest code). */
export interface Host {
  readonly queueMicrotask: (callback: () => void) => void;
  readonly console: Console;
  readonly warn: Console['warn'];
  readonly EventTarget: { prototype: object } | undefined;
}
const captureHost = (): Host => ({
  queueMicrotask: globalThis.queueMicrotask,
  console: globalThis.console,
  warn: globalThis.console.warn,
  EventTarget: (globalThis as { EventTarget?: { prototype: object } }).EventTarget,
});

/** A rifty module by bare id through io's builtin registry; one not registered throws by name. */
function rifty(id: string): Mod {
  const m = loadBuiltin(id);
  return m ?? fail(`node-events: node:${id} is not registered in this realm`);
}

/** The `process` members Node's events calls. */
export const PROCESS_METHODS = ['nextTick', 'emitWarning'] as const;
type ProcessMethod = (typeof PROCESS_METHODS)[number];

/** With no active process (a host-side realm, no guest): Node's effect on the host. */
const FALLBACK: Readonly<Record<ProcessMethod, (host: Host, args: unknown[]) => unknown>> = {
  nextTick: (host, args) =>
    ReflectApply(host.queueMicrotask, undefined, [
      () => ReflectApply(args[0] as Fn, undefined, P().ArrayPrototypeSlice(args, 1)),
    ]),
  emitWarning: (host, args) => {
    const w = args[0] as { name?: unknown; message?: unknown };
    return ReflectApply(host.warn, host.console, [
      `${P().String(w.name)}: ${P().String(w.message)}`,
    ]);
  },
};

/** The active process at call time (ADR-0458: the registry factory, uncached); `null` in a host-side realm. */
export const activeProcess = (): Mod | null => readBuiltinUncached('process');

/** `process` as Node's events reads it: each member forwarded per call to the active process. */
function processBinding(host: Host): Readonly<Record<ProcessMethod, Fn>> {
  const forward =
    (method: ProcessMethod): Fn =>
    (...args) => {
      const p = activeProcess();
      if (p !== null) return ReflectApply(p[method] as Fn, p, args);
      return FALLBACK[method](host, args);
    };
  return { nextTick: forward('nextTick'), emitWarning: forward('emitWarning') };
}

interface UtilFns {
  readonly inspect: Fn;
  readonly format: Fn;
}
let util: UtilFns | undefined;
/** rifty's `util.inspect`/`format` as Node's internal ones, captured now; called before guest code. */
export function bindNodeEventsUtil(u: {
  readonly inspect: unknown;
  readonly format: unknown;
}): void {
  util = { inspect: u.inspect as Fn, format: u.format as Fn };
}
/** A host-side realm's stand-in (no guest runs there): `[Ctor]` as Node's `depth: -1` names an object. */
export const hostSideUtil: UtilFns = {
  inspect: (value) => {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function'))
      return P().String(value);
    const name = (value as { constructor?: { name?: unknown } }).constructor?.name;
    return `[${typeof name === 'string' && name !== '' ? name : 'Object'}]`;
  },
  format: (...args) => {
    let out = '';
    for (let i = 0; i < args.length; i++) out += (i > 0 ? ' ' : '') + P().String(args[i]);
    return out;
  },
};
/**
 * Node's `isInstanceof` over `value`'s collected chain: a `Symbol.hasInstance` of the guest is called
 * (read live, as Node), the default one compares prototypes; no throw.
 */
function isInstance(chain: readonly object[], ctor: { prototype: unknown }): boolean {
  try {
    const key = P().SymbolHasInstance;
    const has = P().ReflectGet(ctor, key);
    if (has !== undefined && has !== null && has !== P().ReflectGet(P().FunctionPrototype, key))
      return P().Boolean(ReflectApply(has as Fn, ctor, [chain[0]]));
    const { prototype } = ctor;
    for (let i = 1; i < chain.length; i++) if (chain[i] === prototype) return true;
  } catch {
    // Node's: not an instance.
  }
  return false;
}
/** A longer chain is not walked: a Proxy's `getPrototypeOf` can return itself, or never end. */
const MAX_CHAIN = 1000;
/**
 * `[Name]` of an object by Node's `getConstructorName` rule (v24.16.0 `internal/util/inspect`) without
 * its `wellKnownPrototypes` shortcut: the first own data `constructor` up the chain that is a named
 * function `value` is an instance of. So a guest that altered a built-in prototype's `constructor` or
 * `Symbol.hasInstance` sees another name and one call of its `hasInstance` (declared, ADR-0580, with
 * Node's type-specific prints). Reads no keys. A trap (or a `name` getter) that throws reaches no
 * caller, a chain past {@link MAX_CHAIN} is not followed: `[Object]`.
 */
export function emitterName(value: object): string {
  const chain: object[] = [];
  try {
    for (let o: object | null = value; o !== null; o = P().ObjectGetPrototypeOf(o)) {
      if (chain.length === MAX_CHAIN) return '[Object]';
      P().ArrayPrototypePush(chain, o);
    }
    for (let i = 0; i < chain.length; i++) {
      const own = P().ObjectGetOwnPropertyDescriptor(chain[i] as object, 'constructor');
      const ctor: unknown = own?.value;
      if (typeof ctor === 'function' && ctor.name !== '' && isInstance(chain, ctor))
        return `[${P().String(ctor.name)}]`;
    }
  } catch {
    return '[Object]';
  }
  return chain.length === 1 ? '[Object: null prototype]' : '[Object <Complex prototype>]';
}
const utilBinding: UtilFns = {
  inspect: (...args) => {
    const value = args[0];
    if (
      (args[1] as { depth?: unknown } | undefined)?.depth === -1 &&
      (typeof value === 'function' || (typeof value === 'object' && value !== null))
    )
      return emitterName(value);
    return ReflectApply((util ?? hostSideUtil).inspect, undefined, args);
  },
  format: (...args) => ReflectApply((util ?? hostSideUtil).format, undefined, args),
};

interface NodeEventTarget {
  readonly isEventTarget: (value: unknown) => boolean;
  readonly kEvents: symbol;
  readonly kResistStopPropagation: symbol;
}
let eventTarget: NodeEventTarget | undefined;
let eventTargetRead = false;
let hostResistSymbol: symbol | undefined;
/**
 * Node's `internal/event_target` where the realm's `EventTarget` is Node's (the isolate guest,
 * ADR-0579), before guest code. After the first read Node's events caches its members: a late bind
 * would leave them stale, so it throws.
 */
export function bindNodeEventTarget(module: NodeEventTarget): void {
  if (eventTargetRead) fail('node-events: internal/event_target bound after its first read');
  eventTarget = module;
}
/**
 * Binds only `kResistStopPropagation` over the host `EventTarget` (native Node or Cs),
 * keeping the host `isEventTarget` brand and unbound `kEvents`. Throws if read already.
 */
export function bindHostEventTargetResistSymbol(symbol: symbol): void {
  if (eventTargetRead) fail('node-events: internal/event_target bound after its first read');
  if (eventTarget !== undefined) fail('node-events: internal/event_target already bound');
  hostResistSymbol = symbol;
}
/** A host `EventTarget`: its brand; optional resist symbol; no Node `kEvents`. */
const hostEventTarget = (host: Host): NodeEventTarget => ({
  isEventTarget: (value) =>
    host.EventTarget !== undefined &&
    P().ObjectPrototypeIsPrototypeOf(host.EventTarget.prototype, value),
  kEvents: P().Symbol('kEvents'),
  kResistStopPropagation: hostResistSymbol ?? P().Symbol('kResistStopPropagation'),
});

type Kind = 'captured' | 'registry' | 'rifty';
interface Entry {
  readonly kind: Kind;
  readonly make: (host: Host) => unknown;
}
/** `require(id)` of an id outside the generated set (the generator's `BINDINGS`). */
export const BINDING_TABLE: Readonly<Record<string, Entry>> = {
  __proto__: null,
  async_hooks: { kind: 'registry', make: () => rifty('async_hooks') },
  buffer: { kind: 'registry', make: () => rifty('buffer') },
  'internal/event_target': {
    kind: 'rifty',
    make: (host: Host) => {
      eventTargetRead = true;
      eventTarget ??= hostEventTarget(host);
      return eventTarget;
    },
  },
  'internal/process/task_queues': {
    kind: 'captured',
    make: (host: Host) => ({ queueMicrotask: host.queueMicrotask }),
  },
  // rifty never builds a startup snapshot; Node's reads its flag buffer (`0`, not `false`).
  'internal/v8/startup_snapshot': {
    kind: 'captured',
    make: () => ({ namespace: { isBuildingSnapshot: () => 0 } }),
  },
  // ADR-0581 §3: the realm's one `kIsNodeError`, for Node's `internal/errors` (its prelude).
  'rifty/io-errors': { kind: 'captured', make: () => ({ kIsNodeError }) },
  util: { kind: 'rifty', make: () => utilBinding },
} as unknown as Readonly<Record<string, Entry>>;

/** The ids the table binds (held to the generated `BINDINGS` by the bindings test). */
export const boundIds = (): string[] => P().ArrayPrototypeSort(P().ObjectKeys(BINDING_TABLE));

type Table = Readonly<Record<string, (host: Host) => unknown>>;
function internalBinding(id: string): never {
  return fail(`node-events: no internalBinding ${id}`);
}

/** What a set was created with (the bindings test holds `primordials` to io's one). */
export interface SetInputs {
  readonly primordials: Readonly<Mod>;
  readonly host: Host;
  readonly process: object;
}
/**
 * A fresh generated set over the bindings, `overrides` replacing table entries or `process` (the
 * mutation runner's mutants; the copy's one set is {@link nodeEventsSet}'s).
 */
export function createNodeEventsSet(
  overrides: { readonly modules?: Table; readonly process?: (host: Host) => object } = {},
): { readonly load: ReturnType<typeof createNodeEvents>; readonly inputs: SetInputs } {
  const host = captureHost();
  const table: Table = { __proto__: null } as unknown as Table;
  const ids = boundIds();
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i] as string;
    (table as Record<string, unknown>)[id] =
      overrides.modules?.[id] ?? (BINDING_TABLE[id] as Entry).make;
  }
  // `table` has a null prototype: a read finds only its own entries.
  const bind = (id: string): unknown => {
    const make = table[id];
    return make === undefined ? fail(`node-events: no binding ${id}`) : make(host);
  };
  const inputs: SetInputs = {
    primordials,
    host,
    process: overrides.process?.(host) ?? processBinding(host),
  };
  return {
    load: createNodeEvents(inputs.primordials, internalBinding, bind, inputs.process),
    inputs,
  };
}

let realm: ReturnType<typeof createNodeEventsSet> | undefined;
let shapeMode: symbol | undefined;
/** This io copy's one generated set (created on first read: io load). */
export function nodeEventsSet(): ReturnType<typeof createNodeEventsSet> {
  if (realm === undefined) {
    realm = createNodeEventsSet();
    shapeMode = realm.load.moduleOf('events').internals?.kShapeMode as symbol | undefined;
  }
  return realm;
}
/**
 * Node's module-local `kShapeMode` of the set, by identity (the generator's `events` epilogue);
 * `undefined` while no set exists — then no emitter of Node's does either. Reading it keeps no set
 * in a bundle (`retireEventEmitterListeners` is in the SDK document entry).
 */
export const nodeShapeMode = (): symbol | undefined => shapeMode;
