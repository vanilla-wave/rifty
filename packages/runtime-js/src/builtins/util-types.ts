/**
 * Node-compatible `node:util/types` runtime type-reflection predicates; also the
 * `internalBinding('types')` of Node's generated comparison (`deep-equal/bindings.ts`).
 *
 * Node asks V8 for an internal slot. Where JS has a side-effect-free call that throws without the
 * slot, that call is the check (an intrinsic captured at load: `Date#getTime`, the `Map`/`Set`
 * `size` getters, `WeakMap#has`, the `RegExp#source` getter, the `ArrayBuffer`/`SharedArrayBuffer`
 * `byteLength` getters, the boxed `valueOf`s, `Error.isError`, the `%TypedArray%` tag getter), so a forged `Symbol.toStringTag`
 * or another realm's value answers as in Node. Declared, no such call: `isPromise`, the iterator,
 * generator, function and `arguments` predicates read the `[[Class]]` brand
 * (`Object.prototype.toString`); an engine without `Error.isError` (Chromium < 134) answers
 * `isNativeError` by `instanceof Error` of this realm. Parity: `cases/util/types.case.ts`,
 * `cases/assert/deep-equal-shapes.case.ts`.
 */
import { primordials } from '@riftydev/io';
import { installedProxyIdentity } from '../internal/proxy-identity.ts';
import { captureViewBytesSharedArrayBuffer } from './view-bytes.ts';

type Fn = (...args: never[]) => unknown;
const P = primordials as unknown as Readonly<Record<string, Fn | undefined>>;
const call = Reflect.apply as (fn: Fn, self: unknown, args: readonly unknown[]) => unknown;
const objToString = Object.prototype.toString;
/** V8 `[[Class]]` brand, e.g. `"Map Iterator"`, `"Arguments"`, `"Number"`. */
function brand(value: unknown): string {
  return (call(objToString as Fn, value, []) as string).slice(8, -1);
}

function isObjectLike(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

/** True when `fn` (a method that throws on a receiver without its slot) accepts `value`. */
function slot(fn: Fn | undefined, ...args: unknown[]): (value: unknown) => boolean {
  return (value) => {
    if (fn === undefined || !isObjectLike(value)) return false;
    try {
      call(fn, value, args);
      return true;
    } catch {
      return false;
    }
  };
}
const getterOf = (proto: object | undefined, key: string): Fn | undefined =>
  proto === undefined ? undefined : (Object.getOwnPropertyDescriptor(proto, key)?.get as Fn);
let SharedArrayBufferCtor = (globalThis as { SharedArrayBuffer?: { prototype: object } })
  .SharedArrayBuffer;
const RegExpPrototype = RegExp.prototype;
let errorIsError = (Error as { isError?: (value: unknown) => boolean }).isError;
const ErrorCtor = Error;

const hasArrayBufferSlot = slot(getterOf(ArrayBuffer.prototype, 'byteLength'));
/** No `SharedArrayBuffer` in the realm (no-COI): none exists. */
let hasSharedArrayBufferSlot = slot(getterOf(SharedArrayBufferCtor?.prototype, 'byteLength'));

/** Re-capture snapshot-absent intrinsics (`Error.isError`, `SharedArrayBuffer`) before guest code. */
export function captureUtilTypesIntrinsics(): void {
  if (errorIsError === undefined) {
    errorIsError = (Error as { isError?: (value: unknown) => boolean }).isError;
  }
  const sab = (globalThis as { SharedArrayBuffer?: { prototype: object } }).SharedArrayBuffer;
  if (sab !== SharedArrayBufferCtor) {
    SharedArrayBufferCtor = sab;
    hasSharedArrayBufferSlot = slot(getterOf(sab?.prototype, 'byteLength'));
  }
  captureViewBytesSharedArrayBuffer();
}

export function isArrayBuffer(value: unknown): value is ArrayBuffer {
  return hasArrayBufferSlot(value);
}

export function isSharedArrayBuffer(value: unknown): value is SharedArrayBuffer {
  return hasSharedArrayBufferSlot(value);
}

export function isAnyArrayBuffer(value: unknown): value is ArrayBuffer | SharedArrayBuffer {
  return hasArrayBufferSlot(value) || hasSharedArrayBufferSlot(value);
}

const arrayBufferIsView = P.ArrayBufferIsView as (value: unknown) => boolean;
/** Node's own (`lib/internal/util/types.js`): the `%TypedArray%.prototype[@@toStringTag]` getter. */
const typedArrayTag = P.TypedArrayPrototypeGetSymbolToStringTag as (value: unknown) => unknown;

export function isArrayBufferView(value: unknown): value is ArrayBufferView {
  return arrayBufferIsView(value);
}

export function isDataView(value: unknown): value is DataView {
  return arrayBufferIsView(value) && typedArrayTag(value) === undefined;
}

export function isTypedArray(
  value: unknown,
): value is
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array
  | BigInt64Array
  | BigUint64Array {
  return typedArrayTag(value) !== undefined;
}

function isTag<T>(name: string) {
  return (value: unknown): value is T => typedArrayTag(value) === name;
}

export const isInt8Array = isTag<Int8Array>('Int8Array');
export const isUint8Array = isTag<Uint8Array>('Uint8Array');
export const isUint8ClampedArray = isTag<Uint8ClampedArray>('Uint8ClampedArray');
export const isInt16Array = isTag<Int16Array>('Int16Array');
export const isUint16Array = isTag<Uint16Array>('Uint16Array');
export const isInt32Array = isTag<Int32Array>('Int32Array');
export const isUint32Array = isTag<Uint32Array>('Uint32Array');
export const isFloat32Array = isTag<Float32Array>('Float32Array');
export const isFloat64Array = isTag<Float64Array>('Float64Array');
export const isBigInt64Array = isTag<BigInt64Array>('BigInt64Array');
export const isBigUint64Array = isTag<BigUint64Array>('BigUint64Array');

function isBrand<T>(name: string) {
  return (value: unknown): value is T => brand(value) === name;
}

const probeKey = {};
export const isMap = slot(getterOf(Map.prototype, 'size')) as (
  value: unknown,
) => value is Map<unknown, unknown>;
export const isSet = slot(getterOf(Set.prototype, 'size')) as (
  value: unknown,
) => value is Set<unknown>;
export const isWeakMap = slot(WeakMap.prototype.has as Fn, probeKey) as (
  value: unknown,
) => value is WeakMap<object, unknown>;
export const isWeakSet = slot(WeakSet.prototype.has as Fn, probeKey) as (
  value: unknown,
) => value is WeakSet<object>;
export const isMapIterator = isBrand<IterableIterator<unknown>>('Map Iterator');
export const isSetIterator = isBrand<IterableIterator<unknown>>('Set Iterator');

export const isDate = slot(Date.prototype.getTime as Fn) as (value: unknown) => value is Date;
const hasRegExpSlot = slot(getterOf(RegExp.prototype, 'source'));
/** The `source` getter answers `RegExp.prototype` of its realm without throwing: not a RegExp. */
export function isRegExp(value: unknown): value is RegExp {
  return value !== RegExpPrototype && hasRegExpSlot(value);
}
export const isPromise = isBrand<Promise<unknown>>('Promise');

export function isNativeError(value: unknown): value is Error {
  return errorIsError !== undefined ? errorIsError(value) : value instanceof ErrorCtor;
}

export function isArgumentsObject(value: unknown): boolean {
  return brand(value) === 'Arguments';
}

export function isGeneratorObject(value: unknown): boolean {
  const b = brand(value);
  return b === 'Generator' || b === 'AsyncGenerator';
}

export function isAsyncFunction(value: unknown): boolean {
  return typeof value === 'function' && brand(value) === 'AsyncFunction';
}

export function isGeneratorFunction(value: unknown): boolean {
  return typeof value === 'function' && brand(value) === 'GeneratorFunction';
}

export const isNumberObject = slot(Number.prototype.valueOf as Fn);
export const isStringObject = slot(String.prototype.valueOf as Fn);
export const isBooleanObject = slot(Boolean.prototype.valueOf as Fn);
export const isSymbolObject = slot(Symbol.prototype.valueOf as Fn);
export const isBigIntObject = slot(BigInt.prototype.valueOf as Fn);

export function isBoxedPrimitive(value: unknown): boolean {
  return (
    isNumberObject(value) ||
    isStringObject(value) ||
    isBooleanObject(value) ||
    isSymbolObject(value) ||
    isBigIntObject(value)
  );
}

export const isWeakRef = isBrand<WeakRef<object>>('WeakRef');

/**
 * Node reads V8's internal tag; a realm has none, so the runtime wraps the realm's `Proxy` before
 * guest code (`internal/proxy-identity.ts`) and answers from what it recorded: every Proxy the
 * program makes (`new Proxy`, `Reflect.construct`, `Proxy.revocable`, a vm context's). Never a
 * trap. A Proxy made before the wrap, or in a realm the runtime did not wrap, reads `false`
 * (compat process.md `util.types.isProxy`).
 */
export function isProxy(value: unknown): boolean {
  return installedProxyIdentity()?.isProxy(value) === true;
}

/**
 * The `node:util/types` module exports — also re-exported as `util.types`.
 */
export const types = {
  isArrayBuffer,
  isSharedArrayBuffer,
  isAnyArrayBuffer,
  isArrayBufferView,
  isDataView,
  isTypedArray,
  isInt8Array,
  isUint8Array,
  isUint8ClampedArray,
  isInt16Array,
  isUint16Array,
  isInt32Array,
  isUint32Array,
  isFloat32Array,
  isFloat64Array,
  isBigInt64Array,
  isBigUint64Array,
  isMap,
  isSet,
  isWeakMap,
  isWeakSet,
  isMapIterator,
  isSetIterator,
  isDate,
  isRegExp,
  isPromise,
  isNativeError,
  isArgumentsObject,
  isGeneratorObject,
  isAsyncFunction,
  isGeneratorFunction,
  isNumberObject,
  isStringObject,
  isBooleanObject,
  isSymbolObject,
  isBigIntObject,
  isBoxedPrimitive,
  isWeakRef,
  isProxy,
};

export default types;
