/**
 * Bindings of Node v24.16.0's generated stream core (ADR-0575 §2; `generated/node-streams.js`):
 * what its modules read outside the generated set — `primordials`, `internalBinding(id)`,
 * `require(id)`, `process`.
 *
 * - `primordials`: Node's own `lib/internal/per_context/primordials.js` (`generated/primordials.js`,
 *   unedited), run once when this module evaluates — before guest code, as Node runs it per
 *   context — so a guest's later `Array.prototype.push = …` or `globalThis.Promise = …` does not
 *   reach the core. One the realm lacks (Chromium 108: `PromiseWithResolvers`, `SymbolDispose`,
 *   `SymbolAsyncDispose`) is absent; creating the core then throws by name (the ES floor is 8c's).
 * - The rest repeats Node's bindings by hand, over those primordials and the host globals captured
 *   at the same moment (`HOST_GLOBALS`): each is a captured host object, a primordial or a rifty
 *   module (member), or a brand check, symbol, data table or named gap probed against Node's
 *   (`tests/integration/node-streams-differential/bindings-vs-node.mts`). The rifty code behind
 *   them does not capture: io's builtin registry (`startsWith`, every `process.*` read), `buffer`,
 *   `events`, `fs`, process' `nextTick`, vfs, … (`runtime-js/post-guest-paths-use-replaceable-intrinsics`).
 * - rifty modules (`buffer`, `events`, `fs`, `string_decoder`, `url`, `util`, `util/types`,
 *   `async_hooks`, `process`) through the builtin registry, when the core first reads them; one
 *   not registered throws by name. The members re-bound as Node internals (`util.inspect`/`format`/
 *   `debuglog`, `util/types` brands, `Buffer[Symbol.species]`) are captured when the core is
 *   created, not at load: io's own test loads this module with no `util` registered; 8c's load
 *   order closes it (`runtime-js/stream-core-node-sources`).
 * - Named gaps: `internal/event_target`'s `kResistStopPropagation`/`kWeakHandler` are fresh symbols a
 *   host `EventTarget` ignores (`runtime-js/stream-core-abort-listeners-host-event-target`);
 *   `FileHandle` (no rifty one: nothing is an instance); StreamBase handles (`stream_wrap`),
 *   `uv.errname`/`getErrorMap`, `emitWarningSync` throw `NotImplementedError` — no path the core
 *   runs without a native handle reaches them.
 *
 * Not imported by any product module until unit 8c (`check:arch`
 * `node-stream-core-has-no-production-importer`).
 */
import { loadBuiltin, readBuiltinUncached } from '../../builtin-registry.ts';
import { NotImplementedError } from '../../errors.ts';
import createNodeStreamCore from './generated/node-streams.js';
import nodePrimordials from './generated/primordials.js';
import { ZLIB_CONSTANTS } from './zlib-constants.ts';

type Fn = (...args: never[]) => unknown;
type Mod = Record<string, unknown>;
type Uncurried = (self: unknown, ...args: unknown[]) => unknown;
type Table = Readonly<Record<string, () => unknown>>;

/** Node's file, run on a fresh object: it fills it, sets a null prototype and freezes it. */
function buildPrimordials(): Readonly<Mod> {
  const p: Mod = {};
  nodePrimordials(undefined, p);
  return p;
}
/** Built when this module evaluates (a pure call: dropped by a bundle that never reads it). */
export const primordials = /* @__PURE__ */ buildPrimordials();
const {
  ArrayBufferIsView,
  ArrayBufferPrototypeGetByteLength,
  Int32Array: Int32ArrayCtor,
  ReflectApply,
  ReflectGetOwnPropertyDescriptor,
  Symbol: SymbolCtor,
  SymbolHasInstance,
  SymbolSpecies,
  TypedArrayPrototypeGetSymbolToStringTag: toStringTag,
  uncurryThis,
} = primordials as {
  ArrayBufferIsView: (v: unknown) => boolean;
  ArrayBufferPrototypeGetByteLength: Uncurried;
  Int32Array: Int32ArrayConstructor;
  ReflectApply: typeof Reflect.apply;
  ReflectGetOwnPropertyDescriptor: typeof Reflect.getOwnPropertyDescriptor;
  Symbol: SymbolConstructor;
  SymbolHasInstance: symbol;
  SymbolSpecies: symbol;
  TypedArrayPrototypeGetSymbolToStringTag: Uncurried;
  uncurryThis: (fn: unknown) => Uncurried;
};

/** The host globals the bindings read (not primordials: web APIs and `SharedArrayBuffer`). */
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
  'SharedArrayBuffer',
] as const;
/** Captured with the primordials. */
function captureHost() {
  const g = globalThis as unknown as Record<(typeof HOST_GLOBALS)[number], unknown>;
  /** `uncurryThis` of a prototype getter; it throws on a value without the slot it reads. */
  const getterOf = (C: unknown, key: string): Uncurried | undefined => {
    const get =
      typeof C === 'function'
        ? ReflectGetOwnPropertyDescriptor((C as { prototype: object }).prototype, key)?.get
        : undefined;
    return get === undefined ? undefined : uncurryThis(get);
  };
  return {
    AbortController: g.AbortController,
    AbortSignal: g.AbortSignal,
    TextEncoder: g.TextEncoder,
    ReadableStream: g.ReadableStream,
    WritableStream: g.WritableStream,
    ByteLengthQueuingStrategy: g.ByteLengthQueuingStrategy,
    CountQueuingStrategy: g.CountQueuingStrategy,
    queueMicrotask: g.queueMicrotask,
    blobSize: getterOf(g.Blob, 'size'),
    readableLocked: getterOf(g.ReadableStream, 'locked'),
    writableLocked: getterOf(g.WritableStream, 'locked'),
    // Not a primordial: Node's file skips `SharedArrayBuffer` (absent without isolation).
    sharedArrayBufferByteLength: getterOf(g.SharedArrayBuffer, 'byteLength'),
  };
}
const host = /* @__PURE__ */ captureHost();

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
 * A rifty module by bare id through io's builtin registry (cached below). The registry reads
 * `String.prototype.startsWith` live; a new registry entry point would change the bundles 8a must
 * leave byte-equal, so that fix is the registry's (`runtime-js/post-guest-paths-use-replaceable-intrinsics`).
 */
function rifty(id: string): Mod {
  const m = loadBuiltin(id);
  if (m === null) throw new Error(`node-streams: node:${id} is not registered in this realm`);
  return m;
}
/** The active process at call time (ADR-0458: read through the registry factory, uncached). */
function active(): Mod {
  const p = readBuiltinUncached('process');
  if (p === null) throw new Error('node-streams: node:process is not registered in this realm');
  return p;
}
/** `process` as the core reads it: `nextTick`, `emitWarning`, `platform`, `noDeprecation`, `stdout`, `stderr`. */
// Node's arity (`nextTick` 1, `emitWarning` 4), the caller's argument list forwarded as given.
const processBinding = {
  nextTick(_callback: unknown): unknown {
    const p = active();
    // biome-ignore lint/style/noArguments: the exact list, without a live array iterator.
    return ReflectApply(p.nextTick as Fn, p, arguments);
  },
  emitWarning(_warning: unknown, _type: unknown, _code: unknown, _ctor: unknown): unknown {
    const p = active();
    // biome-ignore lint/style/noArguments: the exact list, without a live array iterator.
    return ReflectApply(p.emitWarning as Fn, p, arguments);
  },
  get platform(): unknown {
    return active().platform;
  },
  get noDeprecation(): unknown {
    return active().noDeprecation;
  },
  get stdout(): unknown {
    return active().stdout;
  },
  get stderr(): unknown {
    return active().stderr;
  },
};

/** `require(id)` of an id outside the generated set (the generator's `EXPECTED.bindings`). */
const MODULES = {
  __proto__: null,
  async_hooks: () => rifty('async_hooks'),
  buffer: () => rifty('buffer'),
  events: () => rifty('events'),
  fs: () => rifty('fs'),
  string_decoder: () => rifty('string_decoder'),
  url: () => rifty('url'),
  util: () => rifty('util'),
  'internal/abort_controller': () => ({
    AbortController: host.AbortController,
    AbortSignal: host.AbortSignal,
  }),
  // Node: `object?.[kHandle] !== undefined`, the brand of its own Blob; here the host's (or the
  // isolate's Node) Blob brand.
  'internal/blob': () => ({ isBlob: (object: unknown) => branded(host.blobSize, object) }),
  'internal/buffer': () => ({ FastBuffer: atCreation().FastBuffer }),
  'internal/encoding': () => ({ TextEncoder: host.TextEncoder }),
  'internal/event_target': () => ({
    kResistStopPropagation: SymbolCtor('kResistStopPropagation'),
    kWeakHandler: SymbolCtor('kWeak'),
  }),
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
  'internal/process/task_queues': () => ({ queueMicrotask: host.queueMicrotask }),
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
        branded(host.sharedArrayBufferByteLength, args[0]),
    ),
    isArrayBufferView: ArrayBufferIsView,
    isUint8Array: (value: unknown) => toStringTag(value) === 'Uint8Array',
  }),
  // rifty never builds a startup snapshot; Node's reads its flag buffer (`0`, not `false`).
  'internal/v8/startup_snapshot': () => ({ namespace: { isBuildingSnapshot: () => 0 } }),
  'internal/webstreams/queuingstrategies': () => ({
    ByteLengthQueuingStrategy: host.ByteLengthQueuingStrategy,
    CountQueuingStrategy: host.CountQueuingStrategy,
  }),
  'internal/webstreams/readablestream': () => ({
    ReadableStream: host.ReadableStream,
    // Node's: the arrow `isBrandCheck` returns (no name).
    isReadableStream: anonymous((value: unknown) => branded(host.readableLocked, value)),
  }),
  'internal/webstreams/writablestream': () => ({
    WritableStream: host.WritableStream,
    isWritableStream: anonymous((value: unknown) => branded(host.writableLocked, value)),
  }),
} as unknown as Table;
/** `internalBinding(id)` (the generator's `EXPECTED.internalBindings`). */
const INTERNAL = {
  __proto__: null,
  // Only `.zlib` is read (adapters.js:94); the data, no zlib module.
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
} as unknown as Table;

/** The ids the tables bind (the test holds them to the generated `BINDINGS`/`INTERNAL_BINDINGS`). */
export const boundIds = (): { modules: string[]; internalBindings: string[] } => ({
  modules: Object.keys(MODULES).sort(),
  internalBindings: Object.keys(INTERNAL).sort(),
});

const cached = (table: Table, kind: string) => {
  const done: Record<string, unknown> = { __proto__: null } as unknown as Record<string, unknown>;
  return (id: string): unknown => {
    if (id in done) return done[id];
    const make = table[id];
    if (make === undefined) throw new Error(`node-streams: no ${kind} ${id}`);
    const value = make();
    done[id] = value;
    return value;
  };
};

let bindings:
  | {
      readonly primordials: Readonly<Mod>;
      readonly internalBinding: (id: string) => unknown;
      readonly bind: (id: string) => unknown;
      readonly process: object;
    }
  | undefined;
let load: ((id: string) => unknown) | undefined;
let captured: Readonly<Record<string, unknown>> | undefined;
/** The rifty members re-bound as Node internals, as they were when the core was created. */
const atCreation = (): Readonly<Record<string, unknown>> => captured as Readonly<Mod>;
/** What the core is created over (also for the bindings-vs-Node test); rifty members captured now. */
export function coreBindings() {
  if (bindings === undefined) {
    const u = rifty('util');
    const t = rifty('util/types');
    captured = {
      inspect: u.inspect,
      format: u.format,
      debuglog: u.debuglog,
      isNativeError: t.isNativeError,
      isPromise: t.isPromise,
      // Node: `Buffer[SymbolSpecies] === FastBuffer` (readable.js:94 reads it so).
      FastBuffer: (rifty('buffer').Buffer as Record<symbol, unknown>)[SymbolSpecies],
    };
    bindings = {
      primordials,
      internalBinding: cached(INTERNAL, 'internalBinding'),
      bind: cached(MODULES, 'binding'),
      process: processBinding,
    };
  }
  return bindings;
}
/**
 * A module of the generated core by Node's id (`stream`, `stream/promises`, `internal/fs/streams`,
 * …), the core created on first read.
 */
export function nodeStreamModule(id: string): unknown {
  if (load === undefined) {
    const b = coreBindings();
    load = createNodeStreamCore(b.primordials, b.internalBinding, b.bind, b.process);
  }
  return load(id);
}
