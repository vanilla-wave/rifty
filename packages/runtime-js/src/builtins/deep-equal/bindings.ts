/**
 * Inputs of Node v24.16.0's generated `internal/util/comparisons` (ADR-0593): what its modules read
 * outside the generated set. Everything else is upstream's text.
 *
 * - `primordials`: io's one object (Node's own `per_context/primordials.js`, ADR-0580).
 * - `internalBinding('types')`: `../util-types.ts` (internal-slot checks; its header names the
 *   declared ones). `internalBinding('util')`: Node's `ONLY_ENUMERABLE`/`SKIP_SYMBOLS` and
 *   `getOwnNonIndexProperties` (below). `internalBinding('buffer').compare`: byte order of two views.
 * - `buffer`: rifty's `Buffer` (a member of Node's well-known constructors).
 * - `process`: the set's own: `versions.openssl` set, so Node's `isKeyObject`/`isCryptoKey` ask
 *   the `internal/crypto/keys` binding (rifty has WebCrypto keys, not OpenSSL).
 * - `internal/crypto/keys`: no rifty value is a `KeyObject` (rifty has no class); `isCryptoKey` is
 *   the host `CryptoKey`'s `type` getter (an internal-slot check). Two distinct `CryptoKey`s: a
 *   host key's material is not readable synchronously → `internal/crypto/util` throws
 *   `NotImplementedError('util.isDeepStrictEqual.CryptoKey')` (compat ❌).
 * - `internal/errors`: `ERR_INTERNAL_ASSERTION` only (Node's `assert.fail` on an unknown boxed type:
 *   unreachable, every boxed primitive is one of the five checks).
 */
import { NotImplementedError, primordials } from '@riftydev/io';
import { withCode } from '../../internal/primordial-error.ts';
import bufferModule from '../buffer.ts';
import { types } from '../util-types.ts';
import createNodeComparisons from './generated/node-comparisons.js';

type Fn = (...args: never[]) => unknown;
const P = primordials as unknown as Readonly<Record<string, Fn>>;
const call = Reflect.apply as (fn: Fn, self: unknown, args: readonly unknown[]) => unknown;
const keysOf = P.ObjectKeys as (value: object) => string[];
const namesOf = P.ObjectGetOwnPropertyNames as (value: object) => string[];
const symbolsOf = P.ObjectGetOwnPropertySymbols as (value: object) => symbol[];
const isEnumerable = P.ObjectPrototypePropertyIsEnumerable as (
  self: object,
  key: PropertyKey,
) => boolean;
const push = P.ArrayPrototypePush as (self: unknown[], value: unknown) => number;
// Node's primordials are uncurried: `XPrototypeY(self, ...args)`.
const tagOf = P.TypedArrayPrototypeGetSymbolToStringTag as (value: unknown) => unknown;
const lengthOf = P.TypedArrayPrototypeGetLength as (value: unknown) => number;
const U8 = P.Uint8Array as unknown as Uint8ArrayConstructor;
/** A view's bytes; a detached or out-of-bounds one has none (its byte length reads 0), as in Node. */
const view = (value: ArrayBufferView): Uint8Array => {
  const typed = tagOf(value) !== undefined;
  const at = (name: string): unknown =>
    (P[`${typed ? 'TypedArray' : 'DataView'}PrototypeGet${name}`] as (self: unknown) => unknown)(
      value,
    );
  const byteLength = at('ByteLength') as number;
  if (byteLength === 0) return new U8(0);
  return new U8(at('Buffer') as ArrayBuffer, at('ByteOffset') as number, byteLength);
};

/** V8's `PropertyFilter` bits Node's file reads. */
const ONLY_ENUMERABLE = 2;
const SKIP_SYMBOLS = 16;
/** An array index (canonical uint32 below 2^32 − 1): V8's elements, skipped by `kSkipIndices`. */
const isArrayIndex = (key: string): boolean => {
  const n = +key;
  return n < 4294967295 && `${n >>> 0}` === key;
};
/** A typed array's own canonical numeric key is always one of its indices. */
const isNumericKey = (key: string): boolean => `${+key}` === key;

/**
 * Longest array or typed array whose own string keys are listed. JS lists them only with every
 * index (one string each; no call skips indices), so above it only own symbols are: an extra own
 * string key is not seen (declared, compat modules.md, `backlog/runtime-js/deep-equal-long-array-keys`).
 * Set by measurement (ADR-0593 §Consequences).
 */
export const KEY_LIST_BOUND = 2 ** 12;

/**
 * Node's `getOwnNonIndexProperties(object, filter)` for an array or a view (its only callers): own
 * string keys but indices, then own symbols, in property order. A typed array lists its indices
 * first, so its named keys are the tail after the last numeric one; an array may be a Proxy (any
 * key order): every key is tested. Longer than `KEY_LIST_BOUND`: own symbols only (an array's
 * `length` is one more read Node does not make: a Proxy's `get` trap sees it).
 */
function getOwnNonIndexProperties(object: object, filter: number): PropertyKey[] {
  const enumerable = (filter & ONLY_ENUMERABLE) !== 0;
  const typed = tagOf(object) !== undefined;
  const length = typed ? lengthOf(object) : (object as { length?: unknown }).length;
  const out: PropertyKey[] = [];
  if ((length as number) > KEY_LIST_BOUND) {
    if ((filter & SKIP_SYMBOLS) === 0)
      for (const key of symbolsOf(object))
        if (!enumerable || isEnumerable(object, key)) push(out, key);
    return out;
  }
  const names = enumerable ? keysOf(object) : namesOf(object);
  if (typed) {
    let from = names.length;
    while (from > 0 && !isNumericKey(names[from - 1] as string)) from--;
    for (let i = from; i < names.length; i++) push(out, names[i]);
  } else {
    for (const key of names) if (!isArrayIndex(key)) push(out, key);
  }
  if ((filter & SKIP_SYMBOLS) === 0)
    for (const key of symbolsOf(object))
      if (!enumerable || isEnumerable(object, key)) push(out, key);
  return out;
}

const isView = P.ArrayBufferIsView as (value: unknown) => boolean;
/**
 * Node's `compare(a, b)` (`node_buffer.cc`): the views' bytes, then their lengths; a non-view
 * throws its `argument must be a buffer` (reached in loose mode: a `DataView` against an
 * `ArrayBuffer` of its length).
 */
function compare(a: ArrayBufferView, b: ArrayBufferView): number {
  if (!isView(a) || !isView(b))
    throw withCode(
      new (P.TypeError as unknown as TypeErrorConstructor)('argument must be a buffer'),
      'ERR_INVALID_ARG_TYPE',
    );
  const x = view(a);
  const y = view(b);
  const n = x.length < y.length ? x.length : y.length;
  for (let i = 0; i < n; i++)
    if (x[i] !== y[i]) return (x[i] as number) < (y[i] as number) ? -1 : 1;
  return x.length === y.length ? 0 : x.length < y.length ? -1 : 1;
}

const CryptoKeyType = (() => {
  const ctor = (globalThis as { CryptoKey?: unknown }).CryptoKey;
  if (typeof ctor !== 'function') return undefined;
  return Object.getOwnPropertyDescriptor((ctor as { prototype: object }).prototype, 'type')?.get as
    | Fn
    | undefined;
})();
function isCryptoKey(value: unknown): boolean {
  if (CryptoKeyType === undefined || typeof value !== 'object' || value === null) return false;
  try {
    call(CryptoKeyType, value, []);
    return true;
  } catch {
    return false;
  }
}

const ASSERTION_SUFFIX =
  'This is caused by either a bug in Node.js or incorrect usage of Node.js internals.\n' +
  'Please open an issue with this stack trace at https://github.com/nodejs/node/issues\n';
class ERR_INTERNAL_ASSERTION extends Error {
  constructor(message?: string) {
    super(message === undefined ? ASSERTION_SUFFIX : `${message}\n${ASSERTION_SUFFIX}`);
    withCode(this, 'ERR_INTERNAL_ASSERTION');
  }
}

const INTERNAL_BINDINGS: Readonly<Record<string, unknown>> = {
  __proto__: null,
  buffer: { compare },
  types,
  util: { constants: { ONLY_ENUMERABLE, SKIP_SYMBOLS }, getOwnNonIndexProperties },
} as unknown as Record<string, unknown>;
const BINDINGS: Readonly<Record<string, () => unknown>> = {
  __proto__: null,
  buffer: () => ({ Buffer: bufferModule.Buffer }),
  'internal/crypto/keys': () => ({ isKeyObject: () => false, isCryptoKey }),
  'internal/crypto/util': () => {
    throw new NotImplementedError('util.isDeepStrictEqual.CryptoKey');
  },
  'internal/errors': () => ({ codes: { ERR_INTERNAL_ASSERTION } }),
} as unknown as Record<string, () => unknown>;
const unknownId = (kind: string, id: string): never => {
  throw new (P.Error as unknown as ErrorConstructor)(`node-comparisons: no ${kind} ${id}`);
};

interface Comparisons {
  isDeepEqual(a: unknown, b: unknown): boolean;
  isDeepStrictEqual(a: unknown, b: unknown, skipPrototype?: unknown): boolean;
  isPartialStrictEqual(a: unknown, b: unknown): boolean;
}
let set: Comparisons | undefined;
/** Created at first use, as Node's `lazyLoadComparison`. */
function comparisons(): Comparisons {
  set ??= createNodeComparisons(
    primordials as unknown as Readonly<Record<string, unknown>>,
    (id) => INTERNAL_BINDINGS[id] ?? unknownId('internalBinding', id),
    (id) => (BINDINGS[id] ?? unknownId('binding', id))(),
    { __proto__: null, versions: { __proto__: null, openssl: 'host WebCrypto' } },
  )('internal/util/comparisons') as Comparisons;
  return set;
}

/** Node's `isDeepEqual` (loose: `assert.deepEqual`). */
export const isDeepEqual = (a: unknown, b: unknown): boolean => comparisons().isDeepEqual(a, b);
/** Node's `isDeepStrictEqual` (`assert.deepStrictEqual`, `util.isDeepStrictEqual`). */
export const isDeepStrictEqual = (a: unknown, b: unknown, skipPrototype?: unknown): boolean =>
  comparisons().isDeepStrictEqual(a, b, skipPrototype);
/** Node's `isPartialStrictEqual` (`assert.partialDeepStrictEqual`). */
export const isPartialStrictEqual = (a: unknown, b: unknown): boolean =>
  comparisons().isPartialStrictEqual(a, b);
