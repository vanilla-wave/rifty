/**
 * What V8 13.6's `ValueSerializer` reads off a value without running guest code (ADR-0598): its
 * instance type (here a brand check: an intrinsic that throws without the internal slot, captured at
 * bundle load), and `Object::NoSideEffectsToString` for a DataCloneError's message. No trap, getter
 * or `Symbol.toStringTag` read runs where V8 reads a map; a Proxy is told by the realm's record
 * (`proxyIdentity`). Declared (no side-effect-free brand in JS): a Promise, generator, iterator or
 * `Intl` object is told by its prototype chain, an `arguments` object by its `[[Class]]`.
 */
import { proxyIdentity } from '@riftydev/runtime-js/internal';
import { notImplemented } from '../loud.ts';

type Fn = (...args: never[]) => unknown;
export const apply = Reflect.apply as (fn: Fn, self: unknown, args: readonly unknown[]) => unknown;
export const gopd = Object.getOwnPropertyDescriptor;
export const getProto = Object.getPrototypeOf as (o: object) => object | null;
const setProto = Object.setPrototypeOf;
/** Null-prototype array: writes (`arr[arr.length] = v`) never invoke `Array.prototype` setters. */
export const nullList = <T>(): T[] => setProto([], null) as T[];
const objToString = Object.prototype.toString as Fn;
const errToString = Error.prototype.toString;
const fnToString = Function.prototype.toString as Fn;
export const isArray = Array.isArray;
const ErrorCtor = Error;
const rawIsError = (Error as unknown as { isError?: (v: unknown) => boolean }).isError;
const isError = (v: unknown): boolean =>
  rawIsError !== undefined ? rawIsError(v) : v instanceof ErrorCtor;
const getter = (o: object, k: PropertyKey): Fn => gopd(o, k)?.get as Fn;
const maybeGetter = (o: object | undefined, k: PropertyKey): Fn | undefined =>
  o === undefined ? undefined : (gopd(o, k)?.get as Fn | undefined);

export const abByteLength = getter(ArrayBuffer.prototype, 'byteLength');
// ES2024 members: the isolate's V8 (Node 24's) has each; each use checks it (the ES floor's rule,
// ADR-0481), an engine without one is a named gap.
const AB = ArrayBuffer.prototype;
const maxByteLengthGet = gopd(AB, 'maxByteLength')?.get as Fn | undefined;
const resizableGet = gopd(AB, 'resizable')?.get as Fn | undefined;
const detachedGet = gopd(AB, 'detached')?.get as Fn | undefined;
const resizeValue = gopd(AB, 'resize')?.value as Fn | undefined;
const transferValue = gopd(AB, 'transfer')?.value as Fn | undefined;
const lacks = (member: string): never => {
  throw notImplemented(
    `isolate-host.structuredClone(ArrayBuffer.prototype.${member})`,
    'this engine lacks it',
  );
};
export function abMaxByteLength(this: unknown): unknown {
  if (maxByteLengthGet === undefined) return lacks('maxByteLength');
  return apply(maxByteLengthGet, this, []);
}
export function abResizable(this: unknown): unknown {
  if (resizableGet === undefined) return lacks('resizable');
  return apply(resizableGet, this, []);
}
export function abDetached(this: unknown): unknown {
  if (detachedGet === undefined) return lacks('detached');
  return apply(detachedGet, this, []);
}
export function abResize(this: unknown, length: number): unknown {
  if (resizeValue === undefined) return lacks('resize');
  return apply(resizeValue, this, [length]);
}
/** Native, captured before `installTransferGuard` wraps it (marked buffers are refused before here). */
export function abTransfer(this: unknown): unknown {
  if (transferValue === undefined) return lacks('transfer');
  return apply(transferValue, this, []);
}
// Absent with `allowSharedArrayBuffer: false` (web-shim deletes it first): no value is one then.
const SharedArrayBufferCtor = globalThis.SharedArrayBuffer as
  | SharedArrayBufferConstructor
  | undefined;
const sabGetter = SharedArrayBufferCtor && getter(SharedArrayBufferCtor.prototype, 'byteLength');
export const sabByteLength: Fn =
  sabGetter ??
  (() => {
    throw new TypeError('not a SharedArrayBuffer');
  });
const TA = getProto(Uint8Array.prototype) as object;
export const taTag = getter(TA, Symbol.toStringTag);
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
const reHasIndices = maybeGetter(RegExpProto, 'hasIndices');
const reGlobal = getter(RegExpProto, 'global');
const reIgnoreCase = getter(RegExpProto, 'ignoreCase');
const reMultiline = getter(RegExpProto, 'multiline');
const reDotAll = getter(RegExpProto, 'dotAll');
const reUnicode = getter(RegExpProto, 'unicode');
const reUnicodeSets = maybeGetter(RegExpProto, 'unicodeSets');
const reSticky = getter(RegExpProto, 'sticky');
/** Reads V8's RegExp flag slots directly, never invoking guest getters on the receiver. */
export function reFlagsOf(o: object): string {
  let out = '';
  if (reHasIndices !== undefined && apply(reHasIndices, o, [])) out += 'd';
  if (apply(reGlobal, o, [])) out += 'g';
  if (apply(reIgnoreCase, o, [])) out += 'i';
  if (apply(reMultiline, o, [])) out += 'm';
  if (apply(reDotAll, o, [])) out += 's';
  if (apply(reUnicode, o, [])) out += 'u';
  if (reUnicodeSets !== undefined && apply(reUnicodeSets, o, [])) out += 'v';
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
export const wasmMemoryBuffer = maybeGetter(Wasm?.Memory?.prototype, 'buffer');
const wasmMemoryGrow = Wasm?.Memory?.prototype?.grow as Fn | undefined;
const wasmTableLength = maybeGetter(Wasm?.Table?.prototype, 'length');
const wasmGlobalValue = maybeGetter(Wasm?.Global?.prototype, 'value');
const wasmInstanceExports = maybeGetter(Wasm?.Instance?.prototype, 'exports');
const realm = globalThis;
const slice = String.prototype.slice as Fn;
const cut = (s: string, start: number, end?: number): string =>
  apply(slice, s, end === undefined ? [start] : [start, end]) as string;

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

export const isProxy = (v: unknown): boolean => proxyIdentity().isProxy(v);
/** A Proxy's target, `null` once revoked (V8's `JSProxy::target`). */
const proxyTarget = (v: unknown): unknown => proxyIdentity().targetOf(v) ?? null;

/** V8's `JSReceiver::GetDataProperty`: a data property along the chain; an accessor or a Proxy gives undefined. */
export function dataProperty(o: object, key: PropertyKey): unknown {
  for (let at: object | null = o; at !== null; at = getProto(at)) {
    if (isProxy(at)) return undefined;
    const d = gopd(at, key);
    if (d !== undefined) return 'value' in d ? d.value : undefined;
  }
  return undefined;
}

function isIntrinsicProto(o: object): boolean {
  for (let i = 0; i < intrinsicProtos.length; i++)
    if ((intrinsicProtos[i] as readonly [string, object])[1] === o) return true;
  return false;
}
function protoKind(o: object): string | undefined {
  for (let at = getProto(o); at !== null; at = getProto(at)) {
    if (isProxy(at)) return undefined;
    for (let i = 0; i < intrinsicProtos.length; i++) {
      const [name, proto] = intrinsicProtos[i] as readonly [string, object];
      if (at === proto) return name;
    }
  }
  return undefined;
}

function hasPropertyInChain(o: object, key: PropertyKey): boolean {
  for (let at: object | null = o; at !== null; at = getProto(at)) {
    if (isProxy(at)) return true;
    if (gopd(at, key) !== undefined) return true;
  }
  return false;
}

/** Never invokes any `Symbol.toStringTag` getter or Proxy trap along the chain. */
const isArguments = (o: object): boolean =>
  !hasPropertyInChain(o, Symbol.toStringTag) && apply(objToString, o, []) === '[object Arguments]';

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
    tries(frUnregister, o, [{}])
  )
    return 'Exotic';
  if (tries(wasmModuleExports, undefined, [o])) return 'WasmModule';
  // `grow(0)` checks the Wasm Memory slot without reading `.buffer` (which `allowSharedArrayBuffer: false` wraps).
  if (tries(wasmMemoryGrow, o, [0])) return 'WasmMemory';
  if (
    tries(wasmTableLength, o, []) ||
    tries(wasmGlobalValue, o, []) ||
    tries(wasmInstanceExports, o, [])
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
    return tries(abResizable, b, []) && apply(abResizable, b, []) ? 'Object' : ta;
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
  if (p === 'Generator') return 'Generator';
  if (p === 'Array Iterator') return 'ArrayIterator';
  if (p === 'Map Iterator') return 'MapIterator';
  if (p === 'Set Iterator') return 'SetIterator';
  if (isArguments(o)) return 'Arguments';
  return 'Object';
}

const ctorNameRe = /^(?:async\s+)?(?:function\*?|class)\s+([^( {\s]+)/;
const reExec = RegExp.prototype.exec as Fn;
function ctorInternalName(ctor: object): string {
  const nd = gopd(ctor, 'name');
  if (nd && 'value' in nd && typeof nd.value === 'string') return nd.value;
  try {
    const src = apply(fnToString, ctor, []) as string;
    const m = apply(reExec, ctorNameRe, [src]) as RegExpExecArray | null;
    return m !== null && typeof m[1] === 'string' ? m[1] : '';
  } catch {
    return '';
  }
}
function functionText(f: unknown): string {
  let s: string;
  try {
    s = apply(fnToString, f, []) as string;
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
  const tag = dataProperty(o, Symbol.toStringTag);
  return `[object ${typeof tag === 'string' ? tag : className(o)}]`;
}
