/**
 * Bindings of Node v24.16.0's generated stream core (ADR-0575 §2; `generated/node-streams.js`): the
 * `internalBinding(id)` and `require(id)` of what its modules read outside the generated set. A host
 * creates its core as Node does, one per process, over that process object itself (a member call
 * site's receiver is the process, an unbound one's is none):
 * `createNodeStreamCore(b.internalBinding, b.bind, process)` with `b = coreBindings()`. The
 * `primordials` are no parameter: the generated file imports io's one object itself
 * (`primordials/node-primordials.ts`, Node's own `per_context/primordials.js` unedited, ADR-0580).
 *
 * Two capture moments:
 * - module evaluation (before guest code): JS intrinsics — the bindings' own reads come from that
 *   object; plus `LOAD_GLOBALS`. A guest's later `Array.prototype.push = …` or
 *   `globalThis.Promise = …` does not reach the core. One the realm lacks (Chromium 108:
 *   `PromiseWithResolvers`, `SymbolAsyncDispose`; `SymbolDispose` is seeded there by Node v20's rule)
 *   is absent; creating the core then throws by name (the ES floor is 8c's).
 * - the first `coreBindings()` (after the host installs its web classes — the isolate guest's
 *   `setUp()` — and before guest code): `HOST_GLOBALS`, and the rifty members re-bound as Node
 *   internals (`util.inspect`/`format`/`debuglog`, `util/types` brands, `Buffer[Symbol.species]`): io's
 *   own test loads this module with no `util` registered. One the realm lacks then throws by name.
 *
 * The rest repeats Node's bindings by hand: each is a captured host object, a primordial or a rifty
 * module (member), or a brand check, symbol, data table or named gap probed against Node's
 * (`tests/integration/node-streams-differential/bindings-vs-node.mts`). The rifty code behind the
 * bindings does not capture: `buffer`, `events`' hosts, `fs`, process' `nextTick`, vfs, …
 * (`runtime-js/post-guest-paths-use-replaceable-intrinsics`).
 * - `rifty-io/errors`: the realm's one `kIsNodeError` (ADR-0581), in place of `internal/errors`' own.
 * - rifty modules (`buffer`, `events`, `fs`, `string_decoder`, `url`, `util`, `util/types`,
 *   `async_hooks`) through the builtin registry, when the core first reads them; one not registered
 *   throws by name.
 * - Named gaps: `internal/event_target`'s `kResistStopPropagation`/`kWeakHandler` read the symbols
 *   bound by the isolate or the Cs patch (`boundEventTargetSymbols()`), falling back to fresh
 *   ignored symbols if unbound;
 *   `FileHandle` (no rifty one: nothing is an instance); StreamBase handles (`stream_wrap`),
 *   `uv.errname`/`getErrorMap`, `emitWarningSync` throw `NotImplementedError` — no path the core
 *   runs without a native handle reaches them.
 *
 * Imported by a host's wiring alone (none before unit 8c-i, then the isolate guest's selection module;
 * `check:arch` `node-stream-core-has-no-production-importer`).
 */
import { loadBuiltin } from '../../builtin-registry.ts';
import { NotImplementedError, kIsNodeError } from '../../errors.ts';
import { boundEventTargetSymbols } from '../../node-event-target-symbols.ts';
import { primordials } from '../../primordials/node-primordials.ts';
import { ZLIB_CONSTANTS } from './zlib-constants.ts';

type Mod = Record<string, unknown>;
type Uncurried = (self: unknown, ...args: unknown[]) => unknown;
type Table = Readonly<Record<string, () => unknown>>;

const {
  ArrayBufferIsView,
  ArrayBufferPrototypeGetByteLength,
  ArrayPrototypeSort,
  Error: ErrorCtor,
  Int32Array: Int32ArrayCtor,
  ObjectKeys,
  ReflectGetOwnPropertyDescriptor,
  Symbol: SymbolCtor,
  SymbolHasInstance,
  SymbolSpecies,
  TypedArrayPrototypeGetSymbolToStringTag,
  uncurryThis,
} = primordials as unknown as {
  ArrayBufferIsView: (v: unknown) => boolean;
  ArrayBufferPrototypeGetByteLength: Uncurried;
  ArrayPrototypeSort: (self: string[]) => string[];
  Error: ErrorConstructor;
  Int32Array: Int32ArrayConstructor;
  ObjectKeys: (value: object) => string[];
  ReflectGetOwnPropertyDescriptor: typeof Reflect.getOwnPropertyDescriptor;
  Symbol: SymbolConstructor;
  SymbolHasInstance: symbol;
  SymbolSpecies: symbol;
  TypedArrayPrototypeGetSymbolToStringTag: Uncurried;
  uncurryThis: (fn: unknown) => Uncurried;
};

/** `uncurryThis` of a prototype getter; it throws on a value without the slot it reads. */
const getterOf = (C: unknown, key: string): Uncurried | undefined => {
  const get =
    typeof C === 'function'
      ? ReflectGetOwnPropertyDescriptor((C as { prototype: object }).prototype, key)?.get
      : undefined;
  return get === undefined ? undefined : uncurryThis(get);
};
/** JS globals the bindings read that are no primordial, captured when this module evaluates. */
export const LOAD_GLOBALS = ['SharedArrayBuffer'] as const;
// Node's file skips `SharedArrayBuffer` (absent without cross-origin isolation).
const sharedArrayBufferByteLength = /* @__PURE__ */ getterOf(
  (globalThis as { SharedArrayBuffer?: unknown }).SharedArrayBuffer,
  'byteLength',
);
/** The host's web classes the bindings read, captured at the first `coreBindings()`. */
export const HOST_GLOBALS = [
  'AbortController',
  'AbortSignal',
  'TextEncoder',
  'ReadableStream',
  'WritableStream',
  'ByteLengthQueuingStrategy',
  'CountQueuingStrategy',
  'queueMicrotask',
  'Blob',
] as const;
/** `value`, or a throw naming what the realm lacks: no binding is an `undefined` captured in silence. */
function present<T>(value: T | undefined, what: string): T {
  if (value === undefined)
    throw new ErrorCtor(`node-streams: this realm has no ${what} when the core is created`);
  return value;
}
function captureHost() {
  const g = globalThis as unknown as Record<(typeof HOST_GLOBALS)[number], unknown>;
  const global = (name: (typeof HOST_GLOBALS)[number]) => present(g[name], name);
  // No such getter (the isolate's ceiling classes, ADR-0557): nothing is one of theirs.
  const getter = (name: (typeof HOST_GLOBALS)[number], key: string) => getterOf(global(name), key);
  return {
    AbortController: global('AbortController'),
    AbortSignal: global('AbortSignal'),
    TextEncoder: global('TextEncoder'),
    ReadableStream: global('ReadableStream'),
    WritableStream: global('WritableStream'),
    ByteLengthQueuingStrategy: global('ByteLengthQueuingStrategy'),
    CountQueuingStrategy: global('CountQueuingStrategy'),
    queueMicrotask: global('queueMicrotask'),
    blobSize: getter('Blob', 'size'),
    readableLocked: getter('ReadableStream', 'locked'),
    writableLocked: getter('WritableStream', 'locked'),
  };
}
let hostAtCreation: ReturnType<typeof captureHost> | undefined;
const host = (): ReturnType<typeof captureHost> => hostAtCreation as ReturnType<typeof captureHost>;

/** True when `get(value)` does not throw: `value` carries the slot the getter checks. */
function branded(get: Uncurried | undefined, value: unknown): boolean {
  if (get === undefined) return false;
  try {
    get(value);
    return true;
  } catch {
    return false;
  }
}
/** `f` without the name a property key would give it (Node's C++ and returned arrows have none). */
const anonymous = <T>(f: T): T => f;
const gap = (feature: string) => () => {
  throw new NotImplementedError(feature);
};
/** A class whose construction is a named gap (a StreamBase handle rifty has no native for). */
const gapClass = (feature: string) =>
  class {
    constructor() {
      throw new NotImplementedError(feature);
    }
  };

/**
 * A rifty module by bare id through io's builtin registry (cached below; `primordials-only`).
 */
function rifty(id: string): Mod {
  const m = loadBuiltin(id);
  if (m === null) throw new ErrorCtor(`node-streams: node:${id} is not registered in this realm`);
  return m;
}
/** `require(id)` of an id outside the generated set (the generator's `EXPECTED.bindings`). */
const MODULES = {
  __proto__: null,
  async_hooks: () => rifty('async_hooks'),
  // The live module, as Node's core reads its `buffer`: a guest's patch made before zlib.js loads
  // (`kMaxLength`, `Buffer`) reaches it.
  buffer: () => rifty('buffer'),
  events: () => rifty('events'),
  fs: () => rifty('fs'),
  // ADR-0581: this realm's `kIsNodeError`, in place of `internal/errors`' module-local one.
  'rifty-io/errors': () => ({ kIsNodeError }),
  string_decoder: () => rifty('string_decoder'),
  url: () => rifty('url'),
  util: () => rifty('util'),
  'internal/abort_controller': () => ({
    AbortController: host().AbortController,
    AbortSignal: host().AbortSignal,
  }),
  // Node's `internalBinding('symbols').owner_symbol`: the key a zlib handle names its stream by.
  'internal/async_hooks': () => ({ symbols: { owner_symbol: SymbolCtor('owner_symbol') } }),
  // Node: `object?.[kHandle] !== undefined`, the brand of its own Blob; here the host's (or the
  // isolate's Node) Blob brand.
  'internal/blob': () => ({ isBlob: (object: unknown) => branded(host().blobSize, object) }),
  'internal/buffer': () => ({ FastBuffer: atCreation().FastBuffer }),
  'internal/encoding': () => ({ TextEncoder: host().TextEncoder }),
  'internal/event_target': () => {
    const bound = boundEventTargetSymbols();
    return {
      kResistStopPropagation: bound.kResistStopPropagation ?? SymbolCtor('kResistStopPropagation'),
      kWeakHandler: bound.kWeakHandler ?? SymbolCtor('kWeak'),
    };
  },
  'internal/fs/promises': () => ({
    FileHandle: class FileHandle {
      constructor() {
        throw new NotImplementedError('fs.promises.FileHandle');
      }
      static [SymbolHasInstance](): boolean {
        return false;
      }
    },
    kRef: SymbolCtor('kRef'),
    kUnref: SymbolCtor('kUnref'),
  }),
  'internal/process/task_queues': () => ({ queueMicrotask: host().queueMicrotask }),
  'internal/process/warning': () => ({ emitWarningSync: gap('process.emitWarningSync') }),
  // Node's public `util.debuglog` is this function; rifty's `util.debuglog`.
  'internal/util/debuglog': () => ({ debuglog: atCreation().debuglog }),
  // Node's errors read `internal/util/inspect`, not the public `util` object: a guest's later
  // `util.inspect = …` does not reach an `ERR_*` text.
  'internal/util/inspect': () => ({ inspect: atCreation().inspect, format: atCreation().format }),
  // Node's internal/util/types.js: `isUint8Array` by the TypedArray tag getter,
  // `isArrayBufferView` = `ArrayBufferIsView`; `isAnyArrayBuffer` (C++) by the byteLength brands.
  'internal/util/types': () => ({
    // C++: no name, length 0.
    isAnyArrayBuffer: anonymous(
      (...args: unknown[]) =>
        branded(ArrayBufferPrototypeGetByteLength, args[0]) ||
        branded(sharedArrayBufferByteLength, args[0]),
    ),
    isArrayBufferView: ArrayBufferIsView,
    // `stream._isUint8Array`. Named by its key: a bundler renames a top-level function on a collision.
    isUint8Array: (value: unknown) =>
      TypedArrayPrototypeGetSymbolToStringTag(value) === 'Uint8Array',
  }),
  // rifty never builds a startup snapshot; Node's reads its flag buffer (`0`, not `false`).
  'internal/v8/startup_snapshot': () => ({ namespace: { isBuildingSnapshot: () => 0 } }),
  'internal/webstreams/queuingstrategies': () => ({
    ByteLengthQueuingStrategy: host().ByteLengthQueuingStrategy,
    CountQueuingStrategy: host().CountQueuingStrategy,
  }),
  'internal/webstreams/readablestream': () => ({
    ReadableStream: host().ReadableStream,
    // Node's: the arrow `isBrandCheck` returns (no name).
    isReadableStream: anonymous((value: unknown) => branded(host().readableLocked, value)),
  }),
  'internal/webstreams/writablestream': () => ({
    WritableStream: host().WritableStream,
    isWritableStream: anonymous((value: unknown) => branded(host().writableLocked, value)),
  }),
} as unknown as Table;
/** `internalBinding(id)` (the generator's `EXPECTED.internalBindings`). */
const INTERNAL = {
  __proto__: null,
  // Only `.zlib` is read (adapters.js:94, zlib.js:75): the data.
  constants: () => ({ zlib: ZLIB_CONSTANTS }),
  // StreamBase handles: Node's field indices (src/stream_base.h), no native handle to wrap.
  stream_wrap: () => ({
    WriteWrap: gapClass('stream_wrap.WriteWrap'),
    ShutdownWrap: gapClass('stream_wrap.ShutdownWrap'),
    kReadBytesOrError: 0,
    kArrayBufferOffset: 1,
    kBytesWritten: 2,
    kLastWriteWasAsync: 3,
    streamBaseState: new Int32ArrayCtor(4),
  }),
  // C++ IsNativeError/IsPromise: rifty's `util.types` (its declared brand approximation).
  types: () => ({ isNativeError: atCreation().isNativeError, isPromise: atCreation().isPromise }),
  uv: () => ({ UV_EOF: -4095, errname: gap('uv.errname'), getErrorMap: gap('uv.getErrorMap') }),
  // The engine is runtime-js's (ADR-0573): a host binds it over this id (the isolate guest's
  // `node-streams.ts`); a core created without it names the gap at `require('zlib')`.
  zlib: gap('zlib engine binding'),
} as unknown as Table;

/** The ids the tables bind (the test holds them to the generated `BINDINGS`/`INTERNAL_BINDINGS`). */
export const boundIds = (): { modules: string[]; internalBindings: string[] } => ({
  modules: ArrayPrototypeSort(ObjectKeys(MODULES)),
  internalBindings: ArrayPrototypeSort(ObjectKeys(INTERNAL)),
});

const cached = (table: Table, kind: string) => {
  const done: Record<string, unknown> = { __proto__: null } as unknown as Record<string, unknown>;
  return (id: string): unknown => {
    if (id in done) return done[id];
    const make = table[id];
    if (make === undefined) throw new ErrorCtor(`node-streams: no ${kind} ${id}`);
    const value = make();
    done[id] = value;
    return value;
  };
};

/** What the core is created over, beside its process (`createNodeStreamCore`). */
export interface CoreBindings {
  readonly internalBinding: (id: string) => unknown;
  readonly bind: (id: string) => unknown;
}
let bindings: CoreBindings | undefined;
let captured: Readonly<Record<string, unknown>> | undefined;
/** The rifty members re-bound as Node internals, as they were at the first `coreBindings()`. */
const atCreation = (): Readonly<Record<string, unknown>> => captured as Readonly<Mod>;
/** The realm's bindings: host globals and rifty members captured at the first call that finds them all. */
export function coreBindings(): CoreBindings {
  if (bindings === undefined) {
    const hostGlobals = captureHost();
    const member = (id: string, key: string) => present(rifty(id)[key], `${id}.${key}`);
    captured = {
      inspect: member('util', 'inspect'),
      format: member('util', 'format'),
      debuglog: member('util', 'debuglog'),
      isNativeError: member('util/types', 'isNativeError'),
      isPromise: member('util/types', 'isPromise'),
      // Node: `Buffer[SymbolSpecies] === FastBuffer` (readable.js:94 reads it so).
      FastBuffer: present(
        (member('buffer', 'Buffer') as Record<symbol, unknown>)[SymbolSpecies],
        'buffer.Buffer[Symbol.species]',
      ),
    };
    hostAtCreation = hostGlobals;
    bindings = {
      internalBinding: cached(INTERNAL, 'internalBinding'),
      bind: cached(MODULES, 'binding'),
    };
  }
  return bindings;
}
