/**
 * What V8 13.6's `ValueSerializer` reads off a value without running guest code (ADR-0598): its
 * instance type (here a brand check: an intrinsic that throws without the internal slot, captured at
 * bundle load), and `Object::NoSideEffectsToString` for a DataCloneError's message. No trap, getter
 * or `Symbol.toStringTag` read runs where V8 reads a map; a Proxy is told by the realm's record
 * (`proxyIdentity`). Declared (no side-effect-free brand in JS): a Promise, generator, iterator or
 * `Intl` object is told by its prototype chain, an `arguments` object by its `[[Class]]`.
 */
import { proxyIdentity, unmaskSource } from '@riftydev/runtime-js/internal';
import { wasmMemoryKind } from '../web-shim.ts';
import { parseFuncHeaderName } from './func-name.ts';

export { wasmMemoryKind };

type Fn = (...args: never[]) => unknown;
export const apply = Reflect.apply as (fn: Fn, self: unknown, args: readonly unknown[]) => unknown;
export const gopd = Object.getOwnPropertyDescriptor;
export const hasOwn = Object.hasOwn;
export const getProto = Object.getPrototypeOf as (o: object) => object | null;
const setProto = Object.setPrototypeOf;
const TypeErrorCtor = TypeError;
const toStringTag = Symbol.toStringTag;
/** Null-prototype array: writes (`arr[arr.length] = v`) never invoke `Array.prototype` setters. */
export const nullList = <T>(): T[] => setProto([], null) as T[];
const objToString = Object.prototype.toString as Fn;
const errToString = Error.prototype.toString;
const fnToString = Function.prototype.toString as Fn;
export const isArray = Array.isArray;
const isError = (Error as unknown as { isError: (v: unknown) => boolean }).isError;
const getter = (o: object, k: PropertyKey): Fn => gopd(o, k)?.get as Fn;
const maybeGetter = (o: object | undefined, k: PropertyKey): Fn | undefined =>
  o === undefined ? undefined : (gopd(o, k)?.get as Fn | undefined);

const AB = ArrayBuffer.prototype;
export const abByteLength = getter(AB, 'byteLength');
export const abMaxByteLength = getter(AB, 'maxByteLength');
export const abResizable = getter(AB, 'resizable');
export const abDetached = getter(AB, 'detached');
export const abResize = (AB as unknown as { resize: Fn }).resize;
/** Native, captured before `installTransferGuard` wraps it (marked buffers are refused before here). */
export const abTransfer = (AB as unknown as { transfer: Fn }).transfer;
// Absent with `allowSharedArrayBuffer: false` (web-shim deletes it first): no value is one then.
const SharedArrayBufferCtor = globalThis.SharedArrayBuffer as
  | SharedArrayBufferConstructor
  | undefined;
const sabGetter = SharedArrayBufferCtor && getter(SharedArrayBufferCtor.prototype, 'byteLength');
const sabGrowable = maybeGetter(SharedArrayBufferCtor?.prototype, 'growable');
export const sabByteLength: Fn =
  sabGetter ??
  (() => {
    throw new TypeErrorCtor('not a SharedArrayBuffer');
  });
const TA = getProto(Uint8Array.prototype) as object;
export const taTag = getter(TA, toStringTag);
export const taBuffer = getter(TA, 'buffer');
export const taByteOffset = getter(TA, 'byteOffset');
export const taByteLength = getter(TA, 'byteLength');
export const taAt = (TA as { at: Fn }).at;
export const dvBuffer = getter(DataView.prototype, 'buffer');
export const dvByteOffset = getter(DataView.prototype, 'byteOffset');
export const dvByteLength = getter(DataView.prototype, 'byteLength');
export const dateValue = Date.prototype.getTime as Fn;
const RegExpProto = RegExp.prototype;
export const reSource = getter(RegExpProto, 'source');
const reHasIndices = getter(RegExpProto, 'hasIndices');
const reGlobal = getter(RegExpProto, 'global');
const reIgnoreCase = getter(RegExpProto, 'ignoreCase');
const reMultiline = getter(RegExpProto, 'multiline');
const reDotAll = getter(RegExpProto, 'dotAll');
const reUnicode = getter(RegExpProto, 'unicode');
const reUnicodeSets = getter(RegExpProto, 'unicodeSets');
const reSticky = getter(RegExpProto, 'sticky');
/** Reads V8's RegExp flag slots directly, never invoking guest getters on the receiver. */
export function reFlagsOf(o: object): string {
  let out = '';
  if (apply(reHasIndices, o, [])) out += 'd';
  if (apply(reGlobal, o, [])) out += 'g';
  if (apply(reIgnoreCase, o, [])) out += 'i';
  if (apply(reMultiline, o, [])) out += 'm';
  if (apply(reDotAll, o, [])) out += 's';
  if (apply(reUnicode, o, [])) out += 'u';
  if (apply(reUnicodeSets, o, [])) out += 'v';
  if (apply(reSticky, o, [])) out += 'y';
  return out;
}
export const numberValue = Number.prototype.valueOf as Fn;
export const stringValue = String.prototype.valueOf as Fn;
export const booleanValue = Boolean.prototype.valueOf as Fn;
export const bigintValue = BigInt.prototype.valueOf as Fn;
export const symbolValue = Symbol.prototype.valueOf as Fn;
const symbolDescription = getter(Symbol.prototype, 'description');
export const mapHas = Map.prototype.has as Fn;
export const setHas = Set.prototype.has as Fn;
const wmHas = WeakMap.prototype.has as Fn;
const wsHas = WeakSet.prototype.has as Fn;
const wrDeref = WeakRef.prototype.deref as Fn;
const frUnregister = FinalizationRegistry.prototype.unregister as Fn;
const Wasm = typeof WebAssembly === 'object' && WebAssembly !== null ? WebAssembly : undefined;
const wasmModuleExports = Wasm?.Module?.exports as Fn | undefined;
const wasmTableLength = maybeGetter(Wasm?.Table?.prototype, 'length');
const wasmGlobalValue = maybeGetter(Wasm?.Global?.prototype, 'value');
const wasmInstanceExports = maybeGetter(Wasm?.Instance?.prototype, 'exports');
const WasmWithExn = Wasm as unknown as
  | {
      JSTag?: object;
      Tag?: { new (desc: { parameters: string[] }): object; prototype: object };
      Exception?: {
        new (tag: object, values: unknown[]): object;
        prototype: { is: Fn };
      };
    }
  | undefined;
const wasmExceptionIs = WasmWithExn?.Exception?.prototype?.is as Fn | undefined;
const wasmJsTag = WasmWithExn?.JSTag;
const ownWasmTag =
  typeof WasmWithExn?.Tag === 'function' ? new WasmWithExn.Tag({ parameters: [] }) : undefined;
const dummyWasmTag = ownWasmTag ?? wasmJsTag;
const dummyWasmExc =
  ownWasmTag !== undefined && typeof WasmWithExn?.Exception === 'function'
    ? new WasmWithExn.Exception(ownWasmTag, [])
    : undefined;
const disposableDisposed = maybeGetter(
  (globalThis as unknown as { DisposableStack?: { prototype: object } }).DisposableStack?.prototype,
  'disposed',
);
const asyncDisposableDisposed = maybeGetter(
  (globalThis as unknown as { AsyncDisposableStack?: { prototype: object } }).AsyncDisposableStack
    ?.prototype,
  'disposed',
);
const realm = globalThis;
const slice = String.prototype.slice as Fn;
const cut = (s: string, start: number, end?: number): string =>
  apply(slice, s, end === undefined ? [start] : [start, end]) as string;

export const BPE: Readonly<Record<string, number>> = {
  __proto__: null,
  Int8Array: 1,
  Uint8Array: 1,
  Uint8ClampedArray: 1,
  Int16Array: 2,
  Uint16Array: 2,
  Float16Array: 2,
  Int32Array: 4,
  Uint32Array: 4,
  Float32Array: 4,
  Float64Array: 8,
  BigInt64Array: 8,
  BigUint64Array: 8,
  DataView: 1,
} as unknown as Readonly<Record<string, number>>;

/** Prototypes of the instance types JS has no side-effect-free brand for (declared). */
const intrinsicProtos: (readonly [string, object])[] = (() => {
  const list: (readonly [string, object])[] = [];
  const add = (name: string, proto: object | null | undefined): void => {
    if (proto) list.push([name, proto]);
  };
  add('Promise', Promise.prototype);
  type WithPrototype = { prototype: object } | null;
  add('Generator', (getProto(function* () {}) as WithPrototype)?.prototype);
  add('AsyncGenerator', (getProto(async function* () {}) as WithPrototype)?.prototype);
  add('Array Iterator', getProto([][Symbol.iterator]()));
  add('Map Iterator', getProto(new Map().entries()));
  add('Set Iterator', getProto(new Set().values()));
  add('String Iterator', getProto(''[Symbol.iterator]()));
  add('RegExp String Iterator', getProto(/a/[Symbol.matchAll]('')));
  const values = [].values() as unknown as { map?: (f: (x: unknown) => unknown) => object };
  if (typeof values.map === 'function') add('Iterator Helper', getProto(values.map((x) => x)));
  const IterCtor = (globalThis as unknown as { Iterator?: { from?: (v: unknown) => object } })
    .Iterator;
  if (typeof IterCtor?.from === 'function')
    add(
      'WrapForValidIterator',
      getProto(
        IterCtor.from({
          next() {
            return { done: true };
          },
        }),
      ),
    );
  if (wasmExceptionIs === undefined && WasmWithExn?.Tag?.prototype)
    add('WebAssembly.Tag', WasmWithExn.Tag.prototype);
  if (typeof Intl === 'object' && Intl !== null) {
    const intl = Intl as unknown as Record<string, { prototype: object } | undefined>;
    for (const k of [
      'Collator',
      'DateTimeFormat',
      'DisplayNames',
      'ListFormat',
      'Locale',
      'NumberFormat',
      'PluralRules',
      'RelativeTimeFormat',
      'Segmenter',
      'DurationFormat',
    ])
      add(`Intl.${k}`, intl[k]?.prototype);
    const Segmenter = intl.Segmenter as
      | (new () => { segment(s: string): Iterable<unknown> })
      | undefined;
    if (typeof Segmenter === 'function') {
      const seg = new Segmenter().segment('');
      add('Segments', getProto(seg));
      add('Segmenter String Iterator', getProto(seg[Symbol.iterator]()));
    }
  }
  return list;
})();

export function tries(fn: Fn | undefined, self: unknown, args: readonly unknown[]): boolean {
  if (fn === undefined) return false;
  try {
    apply(fn, self, args);
    return true;
  } catch {
    return false;
  }
}

type ProxyIdentity = ReturnType<typeof proxyIdentity>;
let cachedProxyIdentity: ProxyIdentity | undefined;
function getProxyIdentity(): ProxyIdentity {
  if (cachedProxyIdentity === undefined) cachedProxyIdentity = proxyIdentity();
  return cachedProxyIdentity;
}

export const isProxy = (v: unknown): boolean => getProxyIdentity().isProxy(v);
/** A Proxy's target, `null` once revoked (V8's `JSProxy::target`). */
const proxyTarget = (v: unknown): unknown => getProxyIdentity().targetOf(v) ?? null;

/** V8's `JSReceiver::GetDataProperty`: a data property along the chain; an accessor or a Proxy gives undefined. */
export function dataProperty(o: object, key: PropertyKey): unknown {
  for (let at: object | null = o; at !== null; at = getProto(at)) {
    if (isProxy(at)) return undefined;
    const d = gopd(at, key);
    if (d !== undefined) return hasOwn(d, 'value') ? d.value : undefined;
  }
  return undefined;
}

function isIntrinsicProto(o: object): boolean {
  for (let i = 0; i < intrinsicProtos.length; i++)
    if ((intrinsicProtos[i] as readonly [string, object])[1] === o) return true;
  return false;
}
function protoKind(o: object): string | undefined {
  let hops = 0;
  for (let at = getProto(o); at !== null; at = getProto(at)) {
    hops++;
    if (isProxy(at)) return undefined;
    for (let i = 0; i < intrinsicProtos.length; i++) {
      const entry = intrinsicProtos[i] as readonly [string, object];
      if (at === entry[1]) {
        // Generator / AsyncGenerator function `.prototype` objects inherit directly from
        // %GeneratorPrototype% / %AsyncGeneratorPrototype% (1 hop) and are cloneable plain objects;
        // real generator instances sit at >= 2 hops (gen → fn.prototype → %GeneratorPrototype%).
        if (hops === 1 && (entry[0] === 'Generator' || entry[0] === 'AsyncGenerator'))
          return undefined;
        return entry[0];
      }
    }
  }
  return undefined;
}

export function hasPropertyInChain(o: object, key: PropertyKey): boolean {
  for (let at: object | null = o; at !== null; at = getProto(at)) {
    if (isProxy(at)) return true;
    if (gopd(at, key) !== undefined) return true;
  }
  return false;
}

/** Never invokes any `Symbol.toStringTag` getter or Proxy trap along the chain. */
const isArguments = (o: object): boolean =>
  !hasPropertyInChain(o, toStringTag) && apply(objToString, o, []) === '[object Arguments]';

export type Kind =
  | 'Array'
  | 'ArrayBuffer'
  | 'SharedArrayBuffer'
  | 'TypedArray'
  | 'DataView'
  | 'Date'
  | 'RegExp'
  | 'Map'
  | 'Set'
  | 'Wrapper'
  | 'Error'
  | 'WasmModule'
  | 'WasmMemory'
  | 'Exotic'
  | 'Object';

/** The serializer's switch on the instance type (`ValueSerializer::WriteJSReceiver`). */
export function kindOf(o: object): Kind {
  if (isArray(o)) return 'Array';
  if (tries(abByteLength, o, [])) return 'ArrayBuffer';
  if (tries(sabByteLength, o, [])) return 'SharedArrayBuffer';
  if (apply(taTag, o, []) !== undefined) return 'TypedArray';
  if (tries(dvBuffer, o, [])) return 'DataView';
  if (tries(dateValue, o, [])) return 'Date';
  if (o !== RegExpProto && tries(reGlobal, o, [])) return 'RegExp';
  if (tries(mapHas, o, [])) return 'Map';
  if (tries(setHas, o, [])) return 'Set';
  if (
    tries(numberValue, o, []) ||
    tries(stringValue, o, []) ||
    tries(booleanValue, o, []) ||
    tries(bigintValue, o, []) ||
    tries(symbolValue, o, [])
  )
    return 'Wrapper';
  if (isError(o)) return 'Error';
  if (
    tries(wmHas, o, [{}]) ||
    tries(wsHas, o, [{}]) ||
    tries(wrDeref, o, []) ||
    tries(frUnregister, o, [{}]) ||
    tries(disposableDisposed, o, []) ||
    tries(asyncDisposableDisposed, o, [])
  )
    return 'Exotic';
  if (tries(wasmModuleExports, undefined, [o])) return 'WasmModule';
  if (wasmMemoryKind(o) !== 'none') return 'WasmMemory';
  if (
    tries(wasmTableLength, o, []) ||
    tries(wasmGlobalValue, o, []) ||
    tries(wasmInstanceExports, o, []) ||
    (wasmJsTag !== undefined && o === wasmJsTag) ||
    (wasmExceptionIs !== undefined &&
      ((dummyWasmTag !== undefined && tries(wasmExceptionIs, o, [dummyWasmTag])) ||
        (dummyWasmExc !== undefined && tries(wasmExceptionIs, dummyWasmExc, [o]))))
  )
    return 'Exotic';
  if (o === realm) return 'Exotic';
  if (protoKind(o) !== undefined && !isIntrinsicProto(o)) return 'Exotic';
  if (isArguments(o)) return 'Exotic';
  return 'Object';
}

/** V8's `JSReceiver::class_name` for `[object …]`. */
function className(o: object): string {
  if (typeof o === 'function') return 'Function';
  if (isArray(o)) return 'Array';
  if (tries(abByteLength, o, [])) return 'ArrayBuffer';
  if (tries(sabByteLength, o, [])) return 'SharedArrayBuffer';
  if (tries(dateValue, o, [])) return 'Date';
  if (isError(o)) return 'Error';
  if (tries(mapHas, o, [])) return 'Map';
  if (tries(setHas, o, [])) return 'Set';
  if (tries(reGlobal, o, []) && o !== RegExpProto) return 'RegExp';
  const ta = apply(taTag, o, []) as string | undefined;
  if (ta !== undefined) {
    const b = apply(taBuffer, o, []);
    if (tries(abResizable, b, []) && apply(abResizable, b, [])) return 'Object';
    if (sabGrowable !== undefined && tries(sabGrowable, b, []) && apply(sabGrowable, b, [])) {
      // V8 uses ordinary elements for fixed-length GSAB views and RAB_GSAB elements for tracking
      // GSAB views. Without mutating the SAB, a view is provably fixed only when room remains for
      // at least one more whole element (`off + byteLen + bpe <= sabLen`).
      const sabLen = apply(sabByteLength, b, []) as number;
      const off = apply(taByteOffset, o, []) as number;
      const byteLen = apply(taByteLength, o, []) as number;
      const bpe = BPE[ta] ?? 1;
      return off + byteLen + bpe <= sabLen ? ta : 'Object';
    }
    return ta;
  }
  if (tries(numberValue, o, [])) return 'Number';
  if (tries(stringValue, o, [])) return 'String';
  if (tries(booleanValue, o, [])) return 'Boolean';
  if (tries(bigintValue, o, [])) return 'BigInt';
  if (tries(symbolValue, o, [])) return 'Symbol';
  if (tries(wmHas, o, [{}])) return 'WeakMap';
  if (tries(wsHas, o, [{}])) return 'WeakSet';
  if (o === realm) return 'global';
  const p = protoKind(o);
  if (p === 'Generator' || p === 'AsyncGenerator') return 'Generator';
  if (p === 'Array Iterator' || p === 'Map Iterator' || p === 'Set Iterator') return p;
  if (isArguments(o)) return 'Arguments';
  return 'Object';
}

function ctorInternalName(ctor: object): string {
  const hasProto = gopd(ctor, 'prototype') !== undefined;
  try {
    const src = apply(fnToString, unmaskSource(ctor), []) as string;
    const parsed = parseFuncHeaderName(src, hasProto);
    if (parsed === null) return '';
    if (parsed !== '') return parsed;
  } catch {}
  const nd = gopd(ctor, 'name');
  return nd && hasOwn(nd, 'value') && typeof nd.value === 'string' ? nd.value : '';
}
/** V8's `JSReceiver::GetConstructorName()` (checking data `Symbol.toStringTag` first) for duplicate transferables. */
export function transferDuplicateName(o: object): string {
  const tag = dataProperty(o, toStringTag);
  if (typeof tag === 'string') return tag;
  const proto = getProto(o);
  const ctor = proto !== null ? dataProperty(proto, 'constructor') : undefined;
  const name = typeof ctor === 'function' && !isProxy(ctor) ? ctorInternalName(ctor) : '';
  return name !== '' ? name : 'Object';
}
function functionText(f: unknown): string {
  let s: string;
  try {
    s = apply(fnToString, unmaskSource(f), []) as string;
  } catch {
    s = 'function () { [native code] }';
  }
  return s.length > 128 ? `${cut(s, 0, 111)}...<omitted>...${cut(s, -2)}` : s;
}

/** V8's `Object::NoSideEffectsToString`. */
export function describe(v: unknown): string {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'symbol': {
      const d = apply(symbolDescription, v, []) as string | undefined;
      if (d === undefined) return 'Symbol()';
      return `Symbol(${d.length > 128 ? `${cut(d, 0, 56)}...<omitted>...${cut(d, -56)}` : d})`;
    }
    case 'function':
      if (isProxy(v)) return describe(proxyTarget(v));
      return functionText(v);
    case 'object':
      break;
    default:
      return `${v as string}`;
  }
  if (isProxy(v)) return describe(proxyTarget(v));
  const o = v as object;
  const toString = dataProperty(o, 'toString');
  if (isError(o) || toString === errToString) {
    const name = dataProperty(o, 'name');
    const msg = dataProperty(o, 'message');
    const n = typeof name === 'string' ? name : '';
    const m = typeof msg === 'string' ? msg : '';
    if (n === '') return m;
    if (m === '') return n;
    return `${n}: ${m}`;
  }
  if (toString === objToString) {
    const ctor = dataProperty(o, 'constructor');
    if (typeof ctor === 'function' && !isProxy(ctor)) {
      const name = ctorInternalName(ctor);
      if (name !== '') return `#<${name}>`;
    }
  }
  const tag = dataProperty(o, toStringTag);
  return `[object ${typeof tag === 'string' ? tag : className(o)}]`;
}
