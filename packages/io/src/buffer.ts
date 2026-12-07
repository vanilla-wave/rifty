/**
 * Node-compatible `node:buffer` — Node's own shape (`lib/buffer.js`): every Buffer is an instance of
 * `FastBuffer`, a real subclass of `Uint8Array` (ADR-0030); `Buffer` is a plain function whose
 * `prototype` is FastBuffer's, callable with or without `new` (the DEP0005 forms), with the statics.
 * `Buffer[Symbol.species]` is FastBuffer, so typed-array methods (`map`, `Uint8Array.prototype.slice`)
 * build Buffers without passing through the legacy constructor.
 *
 * Per-instance method impls are installed onto the prototype by
 * `installCoreMethods` / `installIntMethods` / `installExtraMethods` from
 * `buffer-prototype.ts`. Their type signatures live here (`declare` on the
 * class body) so the installers need not import the `Buffer` type back —
 * avoiding a runtime circular dep that `pnpm check:arch` would flag.
 */

import {
  type Encoding,
  bufferEncoding,
  byteLengthOf,
  compareSlices,
  encode,
  invalidArgType,
  normalizeEncoding,
  outOfRange,
  resolveEncoding,
} from './buffer-codec.ts';
import { installCoreMethods, installExtraMethods, installIntMethods } from './buffer-prototype.ts';

export type { Encoding };

/**
 * Bundling-robust Buffer brand. The production multi-worker bundle can DUPLICATE
 * this `Buffer` class across chunks (the global `Buffer` install vs the
 * `node:buffer` builtin `require('buffer')` resolves to — verified
 * `globalThis.Buffer !== require('buffer').Buffer` in a prod worker). A plain
 * `instanceof` is then identity-fragile: express's `Buffer.from` (one copy) was
 * rejected by etag's `Buffer.isBuffer` (the other), 500-ing every `res.json`. A
 * `Symbol.for` key is shared across copies, so `isBuffer`/`instanceof Buffer`
 * recognize any rifty Buffer regardless of which class copy created it (the same
 * brand technique the `buffer` npm package uses via `_isBuffer`).
 */
const BUFFER_BRAND = Symbol.for('@riftydev/io.Buffer');

/** Node's `kMaxLength` (`validateNumber(size, 'size', 0, kMaxLength)`). */
const K_MAX_LENGTH = 2 ** 53 - 1;
// Node's `TypedArrayPrototypeSet` primordial: a guest patch of `%TypedArray%.prototype.set` reaches no `from`.
const typedArraySet = Uint8Array.prototype.set;
const reflectApply = Reflect.apply;

/** Node's `FastBuffer`: the class of every Buffer; its prototype is `Buffer.prototype`. */
class FastBuffer extends Uint8Array {
  declare toString: (encoding?: Encoding, start?: number, end?: number) => string;
  declare equals: (other: Uint8Array) => boolean;
  declare write: {
    (string: string, encoding?: Encoding): number;
    (string: string, offset: number, encoding?: Encoding): number;
    (string: string, offset: number, length: number, encoding?: Encoding): number;
  };
  declare swap16: () => Buffer;
  declare swap32: () => Buffer;
  declare swap64: () => Buffer;
  declare compare: (
    other: Uint8Array,
    targetStart?: number,
    targetEnd?: number,
    sourceStart?: number,
    sourceEnd?: number,
  ) => -1 | 0 | 1;
  declare readUInt8: (offset?: number) => number;
  declare readUInt16BE: (offset?: number) => number;
  declare readUInt16LE: (offset?: number) => number;
  declare readUInt32BE: (offset?: number) => number;
  declare readUInt32LE: (offset?: number) => number;
  declare readInt8: (offset?: number) => number;
  declare readInt16BE: (offset?: number) => number;
  declare readInt16LE: (offset?: number) => number;
  declare readInt32BE: (offset?: number) => number;
  declare readInt32LE: (offset?: number) => number;
  declare readBigUInt64BE: (offset?: number) => bigint;
  declare readBigUInt64LE: (offset?: number) => bigint;
  declare readBigInt64BE: (offset?: number) => bigint;
  declare readBigInt64LE: (offset?: number) => bigint;
  declare writeUInt8: (value: number, offset?: number) => number;
  declare writeUInt16BE: (value: number, offset?: number) => number;
  declare writeUInt16LE: (value: number, offset?: number) => number;
  declare writeUInt32BE: (value: number, offset?: number) => number;
  declare writeUInt32LE: (value: number, offset?: number) => number;
  declare writeInt8: (value: number, offset?: number) => number;
  declare writeInt16BE: (value: number, offset?: number) => number;
  declare writeInt16LE: (value: number, offset?: number) => number;
  declare writeInt32BE: (value: number, offset?: number) => number;
  declare writeInt32LE: (value: number, offset?: number) => number;
  declare writeBigUInt64BE: (value: bigint, offset?: number) => number;
  declare writeBigUInt64LE: (value: bigint, offset?: number) => number;
  declare writeBigInt64BE: (value: bigint, offset?: number) => number;
  declare writeBigInt64LE: (value: bigint, offset?: number) => number;
  declare readUIntLE: (offset: number, byteLength: number) => number;
  declare readUIntBE: (offset: number, byteLength: number) => number;
  declare readIntLE: (offset: number, byteLength: number) => number;
  declare readIntBE: (offset: number, byteLength: number) => number;
  declare writeUIntLE: (value: number, offset: number, byteLength: number) => number;
  declare writeUIntBE: (value: number, offset: number, byteLength: number) => number;
  declare writeIntLE: (value: number, offset: number, byteLength: number) => number;
  declare writeIntBE: (value: number, offset: number, byteLength: number) => number;
  declare toJSON: () => { type: 'Buffer'; data: number[] };
  declare readFloatBE: (offset?: number) => number;
  declare readFloatLE: (offset?: number) => number;
  declare readDoubleBE: (offset?: number) => number;
  declare readDoubleLE: (offset?: number) => number;
  declare writeFloatBE: (value: number, offset?: number) => number;
  declare writeFloatLE: (value: number, offset?: number) => number;
  declare writeDoubleBE: (value: number, offset?: number) => number;
  declare writeDoubleLE: (value: number, offset?: number) => number;
  declare indexOf: (
    value: number | string | Uint8Array,
    byteOffsetOrEncoding?: number | Encoding,
    encoding?: Encoding,
  ) => number;
  declare lastIndexOf: (
    value: number | string | Uint8Array,
    byteOffsetOrEncoding?: number | Encoding,
    encoding?: Encoding,
  ) => number;
  declare includes: (
    value: number | string | Uint8Array,
    byteOffsetOrEncoding?: number | Encoding,
    encoding?: Encoding,
  ) => boolean;
  // `declare` shadows Uint8Array's `fill` with the wider Node form.
  declare fill: (
    value: number | string | Uint8Array,
    offsetOrEncoding?: number | Encoding,
    endOrEncoding?: number | Encoding,
    encoding?: Encoding,
  ) => this;
  declare copy: (
    target: Uint8Array,
    targetStart?: number,
    sourceStart?: number,
    sourceEnd?: number,
  ) => number;
}

/** io-internal: Node's `new FastBuffer(buffer, byteOffset, length)` (streams), not the public `Buffer.from`. */
export function bufferView(buffer: ArrayBufferLike, byteOffset: number, length: number): Buffer {
  return new FastBuffer(buffer as ArrayBuffer, byteOffset, length);
}

function validateSize(size: unknown): asserts size is number {
  if (typeof size !== 'number') throw invalidArgType('size', 'of type number', size);
  if (!(size >= 0 && size <= K_MAX_LENGTH)) {
    throw outOfRange('size', `>= 0 && <= ${K_MAX_LENGTH}`, size);
  }
}

function alloc(size: number, fill?: number | string | Uint8Array, encoding?: Encoding): Buffer {
  validateSize(size);
  const buf = new FastBuffer(size);
  // Node: `fill !== undefined && fill !== 0 && size > 0` → `_fill(buf, fill, 0, buf.length, enc)`;
  // the length is the truncated size.
  if (fill !== undefined && fill !== 0 && size > 0) buf.fill(fill, 0, buf.length, encoding);
  return buf;
}

// TODO(backlog: runtime-js/buffer-alloc-events-once-arg-errors) — Node validates `size` here as in `alloc`.
function allocUnsafe(size: number): Buffer {
  return new FastBuffer(size);
}

/**
 * Node's `Buffer.allocUnsafeSlow` — never drawn from the shared pool. We
 * don't pool, so it's identical to {@link allocUnsafe}. Present so
 * `safe-buffer` detects a "real" Buffer: it gates on
 * `from && alloc && allocUnsafe && allocUnsafeSlow` before re-exporting the
 * full surface (incl. {@link isBuffer}), which express's `res.send` needs.
 */
function allocUnsafeSlow(size: number): Buffer {
  return new FastBuffer(size);
}

/** Node's `fromString`: a falsy or non-string encoding is utf8. */
function fromString(value: string, encoding: unknown): Buffer {
  const enc = !encoding || typeof encoding !== 'string' ? 'utf8' : resolveEncoding(encoding);
  const bytes = encode(value, enc);
  const buf = new FastBuffer(bytes.length);
  reflectApply(typedArraySet, buf, [bytes]);
  return buf;
}

/** Node's `fromArrayLike` (pool aside): copies `length` elements, each `ToUint8`. */
function fromArrayLike(obj: ArrayLike<number>): Buffer {
  const length = obj.length;
  if (length <= 0) return new FastBuffer();
  // Node fills a pool slice with `TypedArrayPrototypeSet` below half a pool, else `new FastBuffer(obj)`.
  if (length < 4096) {
    const buf = new FastBuffer(length);
    reflectApply(typedArraySet, buf, [obj, 0]);
    return buf;
  }
  return new FastBuffer(obj);
}

/** Node's `fromObject`: an array-like / view (copy) or a `toJSON()` record; `undefined` otherwise. */
function fromObject(obj: Record<string, unknown>): Buffer | undefined {
  if (obj.length !== undefined || isAnyArrayBuffer(obj.buffer)) {
    if (typeof obj.length !== 'number') return new FastBuffer();
    return fromArrayLike(obj as unknown as ArrayLike<number>);
  }
  if (obj.type === 'Buffer' && Array.isArray(obj.data)) return fromArrayLike(obj.data);
  return undefined;
}

// Explicit overloads keep Node's calling conventions typed.
function from(value: string, encoding?: Encoding): Buffer;
function from(value: ArrayBufferLike, offset?: number, length?: number): Buffer;
function from(value: Uint8Array | ArrayLike<number>): Buffer;
function from(value: unknown, encodingOrOffset?: unknown, length?: unknown): Buffer;
/** Node's `Buffer.from` (`lib/buffer.js`), step for step. */
function from(value: unknown, encodingOrOffset?: unknown, length?: unknown): Buffer {
  if (typeof value === 'string') return fromString(value, encodingOrOffset);
  if (typeof value === 'object' && value !== null) {
    if (isAnyArrayBuffer(value)) return fromArrayBuffer(value, encodingOrOffset, length);
    const obj = value as Record<PropertyKey, unknown> & { valueOf?: () => unknown };
    // biome-ignore lint/complexity/useOptionalChain: Node's `&&` (a falsy non-function `valueOf` is no call).
    const valueOf = obj.valueOf && obj.valueOf();
    if (
      valueOf != null &&
      valueOf !== value &&
      (typeof valueOf === 'string' || typeof valueOf === 'object')
    ) {
      return from(valueOf, encodingOrOffset, length);
    }
    const b = fromObject(obj);
    if (b) return b;
    const toPrimitive = obj[Symbol.toPrimitive];
    if (typeof toPrimitive === 'function') {
      const primitive = (toPrimitive as (hint: string) => unknown).call(obj, 'string');
      if (typeof primitive === 'string') return fromString(primitive, encodingOrOffset);
    }
  }
  throw invalidArgType(
    'first argument',
    'of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object',
    value,
  );
}

/** Node's `Buffer.of` (an arrow: not constructible). */
const of = (...items: number[]): Buffer => {
  const buf = new FastBuffer(items.length);
  for (let k = 0; k < items.length; k++) buf[k] = items[k] as number;
  return buf;
};

function concat(list: readonly Uint8Array[], totalLength?: number): Buffer {
  let len = totalLength;
  if (len === undefined) {
    len = 0;
    for (const a of list) len += a.length;
  }
  const out = new FastBuffer(len);
  let offset = 0;
  for (const a of list) {
    const remaining = len - offset;
    const take = a.subarray(0, Math.min(a.length, remaining));
    out.set(take, offset);
    offset += take.length;
    if (offset >= len) break;
  }
  return out;
}

function byteLength(s: string | ArrayBufferView | ArrayBufferLike, encoding?: Encoding): number {
  if (typeof s !== 'string') {
    // Node: a view or raw store is its byteLength, whatever the encoding.
    if (ArrayBuffer.isView(s) || isAnyArrayBuffer(s)) return s.byteLength;
    throw invalidArgType('string', 'of type string or an instance of Buffer or ArrayBuffer', s);
  }
  if (s.length === 0) return 0;
  // Node falls back to utf8 for a falsy or unknown encoding (no throw).
  return byteLengthOf(s, (encoding ? bufferEncoding(encoding) : undefined) ?? 'utf8');
}

function isBuffer(v: unknown): boolean {
  return (
    v instanceof Uint8Array && (v as unknown as Record<symbol, unknown>)[BUFFER_BRAND] === true
  );
}

/** Node's `Buffer.isEncoding`: a non-empty string `normalizeEncoding` maps. */
function isEncoding(encoding: unknown): boolean {
  return (
    typeof encoding === 'string' &&
    encoding.length !== 0 &&
    normalizeEncoding(encoding) !== undefined
  );
}

/**
 * Static comparator. Node's runtime honours only the first two args
 * (verified via parity-runner; `Buffer.compare.length === 2`), but its docs
 * leave room for range params and the instance method already supports them.
 * We widen the signature symmetrically — extras honoured via `subarray(...)`
 * — so a future Node adopting this surface forces no typing churn here.
 */
function compare(
  a: Uint8Array,
  b: Uint8Array,
  targetStart = 0,
  targetEnd: number = b.length,
  sourceStart = 0,
  sourceEnd: number = a.length,
): -1 | 0 | 1 {
  return compareSlices(a.subarray(sourceStart, sourceEnd), b.subarray(targetStart, targetEnd));
}

/**
 * `Buffer.copyBytesFrom(view[, offset[, length]])` (v18.16) — copies a window
 * of a TypedArray's underlying bytes into a NEW Buffer (explicit copy, NOT the
 * aliasing `Buffer.from(arrayBuffer)`). `offset`/`length` are in the view's
 * ELEMENTS, so the byte window is `byteOffset + offset*BYTES_PER_ELEMENT`,
 * `length*BYTES_PER_ELEMENT` bytes.
 */
function copyBytesFrom(
  view: ArrayBufferView & { BYTES_PER_ELEMENT?: number; length?: number },
  offset = 0,
  length?: number,
): Buffer {
  // Node requires a TypedArray and explicitly REJECTS a DataView (which is an
  // ArrayBufferView but has no BYTES_PER_ELEMENT) — match that, never silently
  // treat a DataView as 1 byte/element.
  if (!ArrayBuffer.isView(view) || view.BYTES_PER_ELEMENT === undefined) {
    const e = new TypeError('The "view" argument must be an instance of TypedArray.');
    (e as { code?: string }).code = 'ERR_INVALID_ARG_TYPE';
    throw e;
  }
  // Node validates offset/length with the generic integer validator (ERR_INVALID_ARG_TYPE
  // for a non-number, ERR_OUT_OF_RANGE for non-integer / out of [0, MAX_SAFE_INTEGER]) —
  // never silently coerce a string/float/NaN/negative through the Uint8Array ctor.
  const checkInt = (v: unknown, name: string): void => {
    if (typeof v !== 'number') {
      const e = new TypeError(
        `The "${name}" argument must be of type number. Received ${v === null ? 'null' : `type ${typeof v}`}`,
      );
      (e as { code?: string }).code = 'ERR_INVALID_ARG_TYPE';
      throw e;
    }
    const rng = (detail: string): RangeError => {
      const e = new RangeError(`The value of "${name}" is out of range. ${detail}`);
      (e as { code?: string }).code = 'ERR_OUT_OF_RANGE';
      return e;
    };
    if (!Number.isInteger(v)) throw rng(`It must be an integer. Received ${v}`);
    if (v < 0 || v > Number.MAX_SAFE_INTEGER) {
      throw rng(`It must be >= 0 && <= ${Number.MAX_SAFE_INTEGER}. Received ${v}`);
    }
  };
  checkInt(offset, 'offset');
  if (length !== undefined) checkInt(length, 'length');
  // Node CLAMPS the element window to the view's bounds (offset > count → empty;
  // length > remaining → truncated). Use subarray (which clamps) rather than a
  // hand-computed byte window that would throw "Invalid typed array length".
  const win = (
    view as unknown as { subarray(begin: number, end?: number): ArrayBufferView }
  ).subarray(offset, length === undefined ? undefined : offset + length);
  const src = new Uint8Array(win.buffer as ArrayBuffer, win.byteOffset, win.byteLength);
  const out = new FastBuffer(src.length);
  out.set(src);
  return out;
}

const arrayBufferByteLength = /* @__PURE__ */ Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  'byteLength',
)?.get;
const sharedArrayBufferByteLength =
  typeof SharedArrayBuffer === 'undefined'
    ? undefined
    : /* @__PURE__ */ Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, 'byteLength')
        ?.get;

/** Raw backing-store predicate; intrinsic getters also recognize foreign realms. */
function isAnyArrayBuffer(value: unknown): value is ArrayBuffer | SharedArrayBuffer {
  if (typeof value !== 'object' || value === null) return false;
  if (arrayBufferByteLength !== undefined) {
    try {
      arrayBufferByteLength.call(value);
      return true;
    } catch {
      // Try the shared backing-store intrinsic.
    }
  }
  if (sharedArrayBufferByteLength === undefined) return false;
  try {
    sharedArrayBufferByteLength.call(value);
    return true;
  } catch {
    return false;
  }
}

/** Node's raw-store overload: coerce bounds once, then return an aliasing view. */
function fromArrayBuffer(
  backingStore: ArrayBuffer | SharedArrayBuffer,
  byteOffsetValue: unknown,
  lengthValue: unknown,
): Buffer {
  let byteOffset = 0;
  if (byteOffsetValue !== undefined) {
    byteOffset = +(byteOffsetValue as number);
    if (Number.isNaN(byteOffset)) byteOffset = 0;
  }

  const maxLength = backingStore.byteLength - byteOffset;
  if (maxLength < 0) throw bufferOutOfBounds('offset');

  let length: number | undefined;
  if (lengthValue !== undefined) {
    length = +(lengthValue as number);
    if (length > 0) {
      if (length > maxLength) throw bufferOutOfBounds('length');
    } else {
      length = 0;
    }
  }

  return new FastBuffer(backingStore as ArrayBuffer, byteOffset, length);
}

function bufferOutOfBounds(name: 'offset' | 'length'): RangeError {
  const error = new RangeError(`"${name}" is outside of buffer bounds`);
  (error as RangeError & { code?: string }).code = 'ERR_BUFFER_OUT_OF_BOUNDS';
  return error;
}

/** The `Buffer` value: Node's function and statics (`Buffer` the type is a FastBuffer instance). */
export interface BufferConstructor {
  (arg: unknown, encodingOrOffset?: unknown, length?: unknown): Buffer;
  new (arg: unknown, encodingOrOffset?: unknown, length?: unknown): Buffer;
  readonly prototype: Buffer;
  readonly [Symbol.species]: typeof FastBuffer;
  poolSize: number;
  from: typeof from;
  copyBytesFrom: typeof copyBytesFrom;
  of: typeof of;
  alloc: typeof alloc;
  allocUnsafe: typeof allocUnsafe;
  allocUnsafeSlow: typeof allocUnsafeSlow;
  isBuffer: typeof isBuffer;
  compare: typeof compare;
  isEncoding: typeof isEncoding;
  concat: typeof concat;
  byteLength: typeof byteLength;
}

/** Node's `name` of a prototype method that is not its key (`lib/internal/buffer.js`); the rest are their key. */
const NODE_METHOD_NAMES: Readonly<Record<string, string>> = {
  readUInt8: '',
  readUInt16LE: '',
  readUInt16BE: '',
  readUInt32LE: '',
  readUInt32BE: '',
  readInt8: '',
  readInt16LE: '',
  readInt16BE: '',
  readInt32LE: '',
  readInt32BE: '',
  readFloatLE: 'readFloatForwards',
  readFloatBE: 'readFloatBackwards',
  readDoubleLE: 'readDoubleForwards',
  readDoubleBE: 'readDoubleBackwards',
  writeFloatLE: 'writeFloatForwards',
  writeFloatBE: 'writeFloatBackwards',
  writeDoubleLE: 'writeDoubleForwards',
  writeDoubleBE: 'writeDoubleBackwards',
};

/**
 * Every name of `Buffer`, its class, statics and prototype methods, set here once as Node's: a bundler
 * renames or drops identifiers (`Buffer3` beside `export const Buffer`, minified `n`, `compare2`).
 * Proven bundled three ways against live Node: `tests/buffer-names-bundled.test.ts`.
 */
function nameAsNode(
  buffer: object,
  fastBuffer: object,
  statics: Readonly<Record<string, object>>,
): void {
  const name = (fn: object, value: string): void => {
    Object.defineProperty(fn, 'name', { value, configurable: true });
  };
  name(buffer, 'Buffer');
  name(fastBuffer, 'FastBuffer');
  for (const [key, fn] of Object.entries(statics)) name(fn, key);
  const proto = (fastBuffer as { prototype: object }).prototype;
  for (const key of Object.getOwnPropertyNames(proto)) {
    const fn: unknown = Object.getOwnPropertyDescriptor(proto, key)?.value;
    if (key === 'constructor' || typeof fn !== 'function') continue;
    name(fn, Object.hasOwn(NODE_METHOD_NAMES, key) ? (NODE_METHOD_NAMES[key] as string) : key);
  }
}

export type Buffer = FastBuffer;
// Keep initialization with the exported value so unused root imports can drop it.
export const Buffer = /* @__PURE__ */ (() => {
  /**
   * Node's `Buffer(arg, encodingOrOffset, length)`, `new` or not: a number is `Buffer.alloc`, the rest
   * `Buffer.from` (both read off `Buffer` per call, as Node). A `new` call returns that object, so
   * `new class extends Buffer {}(…)` is a plain Buffer, as in Node.
   * DEP0005 is never emitted: Node warns once per process for a caller outside `node_modules`
   * (its stack walk); rifty has no caller test (ADR-0574 §Corrections, the manager's 2026-12-06
   * extension) — TODO(backlog: runtime-js/node-modules-caller-detection).
   */
  // Named by its property key: a declaration named `Buffer` shadows this export, so a bundler
  // renames it (`Buffer3`) and V8 prints that in frames (`bundle-public-names.test.ts`).
  const Buffer = {
    // biome-ignore lint/complexity/useArrowFunction: `new Buffer(…)` needs a constructor.
    Buffer: function (arg: unknown, encodingOrOffset?: unknown, length?: unknown): FastBuffer {
      if (typeof arg === 'number') {
        if (typeof encodingOrOffset === 'string') {
          throw invalidArgType('string', 'of type string', arg);
        }
        return Buffer.alloc(arg);
      }
      return Buffer.from(arg, encodingOrOffset, length);
    },
  }.Buffer as unknown as BufferConstructor;
  (Buffer as { prototype: unknown }).prototype = FastBuffer.prototype;
  FastBuffer.prototype.constructor = Buffer;
  Object.setPrototypeOf(Buffer, Uint8Array);
  // Node's own property order and attributes: plain assignments.
  Buffer.poolSize = 8192;
  Buffer.from = from;
  Buffer.copyBytesFrom = copyBytesFrom;
  Buffer.of = of;
  Buffer.alloc = alloc;
  Buffer.allocUnsafe = allocUnsafe;
  Buffer.allocUnsafeSlow = allocUnsafeSlow;
  Buffer.isBuffer = isBuffer;
  Buffer.compare = compare;
  Buffer.isEncoding = isEncoding;
  Buffer.concat = concat;
  Buffer.byteLength = byteLength;
  Object.defineProperty(Buffer, Symbol.species, {
    configurable: true,
    get: function get() {
      return FastBuffer;
    },
  });
  const ordinaryHasInstance = Function.prototype[Symbol.hasInstance];
  /**
   * Brand-based `instanceof` so `x instanceof Buffer` holds across DUPLICATE
   * copies in the prod bundle (see {@link BUFFER_BRAND}); not Node's (no own
   * `Symbol.hasInstance`). A plain `Uint8Array` (no brand) is still not a Buffer;
   * the `Uint8Array` guard keeps a bare branded plain object out (Node: `false`).
   * A subclass (`class X extends Buffer`) inherits it: it answers ordinarily, as Node.
   */
  Object.defineProperty(Buffer, Symbol.hasInstance, {
    configurable: true,
    writable: true,
    value: function (this: unknown, value: unknown): boolean {
      if (this !== Buffer) return Reflect.apply(ordinaryHasInstance, this, [value]);
      return isBuffer(value);
    },
  });
  installCoreMethods(FastBuffer);
  installIntMethods(FastBuffer);
  installExtraMethods(FastBuffer);
  Object.defineProperty(FastBuffer.prototype, BUFFER_BRAND, { value: true });
  nameAsNode(Buffer, FastBuffer, {
    from,
    copyBytesFrom,
    of,
    alloc,
    allocUnsafe,
    allocUnsafeSlow,
    isBuffer,
    compare,
    isEncoding,
    concat,
    byteLength,
  });
  return Buffer;
})();

export type BufferLike = Buffer;

// `node:buffer.INSPECT_MAX_BYTES` — the live truncation threshold the inspector
// (`runtime-js/repl/inspect.ts` `<Buffer …>` renderer) reads. Mutable so user
// code's `buffer.INSPECT_MAX_BYTES = N` actually changes truncation (Node
// parity); the `node:buffer` export is a getter/setter over this cell.
let inspectMaxBytes = 50;
export function getInspectMaxBytes(): number {
  return inspectMaxBytes;
}
export function setInspectMaxBytes(n: number): void {
  // Node validates the assignment: number-typed (ERR_INVALID_ARG_TYPE) and >= 0
  // (ERR_OUT_OF_RANGE) — never silently store a string/null/negative.
  if (typeof n !== 'number') {
    const e = new TypeError(
      `The "INSPECT_MAX_BYTES" argument must be of type number. Received ${n === null ? 'null' : `type ${typeof n}`}`,
    );
    (e as { code?: string }).code = 'ERR_INVALID_ARG_TYPE';
    throw e;
  }
  // `!(n >= 0)` rejects negatives AND NaN (Node's `>= 0` validator throws ERR_OUT_OF_RANGE
  // for NaN too — `n < 0` alone would silently store NaN).
  if (!(n >= 0)) {
    const e = new RangeError(
      `The value of "INSPECT_MAX_BYTES" is out of range. It must be >= 0. Received ${n}`,
    );
    (e as { code?: string }).code = 'ERR_OUT_OF_RANGE';
    throw e;
  }
  inspectMaxBytes = n;
}

/**
 * Coerce a Buffer / TypedArray / ArrayBuffer to a byte view (no copy). Node's
 * `isUtf8`/`isAscii` accept exactly those and REJECT a DataView (an ArrayBufferView
 * with no `BYTES_PER_ELEMENT`) with `ERR_INVALID_ARG_TYPE` — match that.
 */
function asByteView(input: unknown): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (isAnyArrayBuffer(input)) return new Uint8Array(input as ArrayBuffer);
  if (
    ArrayBuffer.isView(input) &&
    (input as { BYTES_PER_ELEMENT?: number }).BYTES_PER_ELEMENT !== undefined
  ) {
    const v = input as ArrayBufferView;
    return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  }
  const e = new TypeError(
    'The "input" argument must be an instance of ArrayBuffer, Buffer, or TypedArray.',
  );
  (e as { code?: string }).code = 'ERR_INVALID_ARG_TYPE';
  throw e;
}

/** `node:buffer.isUtf8` — true iff the bytes are well-formed UTF-8 (fatal decode round-trip). */
export function isUtf8(input: unknown): boolean {
  const bytes = asByteView(input);
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** `node:buffer.isAscii` — true iff every byte is 7-bit ASCII (< 0x80). */
export function isAscii(input: unknown): boolean {
  const bytes = asByteView(input);
  for (let i = 0; i < bytes.length; i++) {
    if ((bytes[i] ?? 0) > 0x7f) return false;
  }
  return true;
}

export default { Buffer };
