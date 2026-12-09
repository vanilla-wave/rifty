/**
 * The value codec of host-function calls (ADR-0591 §5): one plain value as bytes, both ways —
 * encoded where a value is made (the guest's realm, the consumer's), decoded on the trusted side as
 * hostile input. Encoding reads own data descriptors and typed arrays' internal slots through
 * intrinsics captured at load, never a guest getter or `[[Get]]` of an accessor; a Proxy is told by
 * the caller's `isProxy` before any of its traps runs. Format, little-endian, `tag u8` + payload:
 * 0 undefined, 1 null, 2 false, 3 true, 4 f64, 5 latin1 string (u32 length, a byte per code unit
 * ≤ U+00FF), 6 string (u32 length, UTF-16LE code units), 7 bytes (u32 length), 8 array (u32 count,
 * items), 9 plain object (u32 count, key as 5/6 + value).
 */

/** A value's encoded size, each way (ADR-0591 §6). */
export const MAX_HOST_VALUE_BYTES = 32 * 2 ** 20;
/** Objects and arrays nested in one value. */
export const MAX_HOST_DEPTH = 64;
/** Calls of one run in flight. */
export const MAX_HOST_CALLS = 64;

/** Why a value does not cross: `limit` a bound (`RangeError`), else not a plain value (`TypeError`). */
export class HostValueRefusal {
  readonly limit: boolean;
  readonly detail: string;
  constructor(limit: boolean, detail: string) {
    this.limit = limit;
    this.detail = detail;
  }
}

// Captured at load: a guest's replacement reaches no encode.
const { apply: reflectApply, ownKeys } = Reflect;
const {
  getPrototypeOf,
  getOwnPropertyDescriptor,
  hasOwn,
  defineProperty,
  prototype: ObjectPrototype,
} = Object;
const { isArray } = Array;
const ArrayPrototype = Array.prototype;
const { fromCharCode } = String;
const StringOf = String;
const Uint8ArrayOf = Uint8Array;
const uint8Slice = Uint8Array.prototype.slice;
const charCodeAt = String.prototype.charCodeAt;
const TypedArrayPrototype = getPrototypeOf(Uint8Array.prototype) as object;
const slot = (name: PropertyKey) =>
  getOwnPropertyDescriptor(TypedArrayPrototype, name)?.get as (this: unknown) => unknown;
const typedArrayTag = slot(Symbol.toStringTag);
const typedArrayLength = slot('length');
const typedArrayByteLength = slot('byteLength');
const uint8Set = Uint8Array.prototype.set;
const float64Bytes = new Float64Array(1);
const float64Of = new Uint8Array(float64Bytes.buffer);
const LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

const refuse = (detail: string): never => {
  throw new HostValueRefusal(false, detail);
};
const tooLarge = (): never => {
  throw new HostValueRefusal(true, `more than ${MAX_HOST_VALUE_BYTES} encoded bytes`);
};

/** The `Uint8Array` (any class) `value` is, by its internal slot, or undefined. */
function uint8Of(value: object): Uint8Array | undefined {
  return reflectApply(typedArrayTag, value, []) === 'Uint8Array'
    ? (value as Uint8Array)
    : undefined;
}

class Writer {
  bytes = new Uint8ArrayOf(256);
  at = 0;
  room(n: number): void {
    if (this.at + n > MAX_HOST_VALUE_BYTES) tooLarge();
    const has = reflectApply(typedArrayByteLength, this.bytes, []) as number;
    if (this.at + n <= has) return;
    let size = has * 2;
    while (size < this.at + n) size *= 2;
    const grown = new Uint8ArrayOf(size);
    reflectApply(uint8Set, grown, [this.bytes]);
    this.bytes = grown;
  }
  u8(v: number): void {
    this.room(1);
    this.bytes[this.at++] = v;
  }
  u32(v: number): void {
    this.room(4);
    const b = this.bytes;
    b[this.at++] = v & 255;
    b[this.at++] = (v >>> 8) & 255;
    b[this.at++] = (v >>> 16) & 255;
    b[this.at++] = v >>> 24;
  }
  string(s: string): void {
    const n = s.length;
    let wide = false;
    for (let i = 0; i < n; i++) {
      if ((reflectApply(charCodeAt, s, [i]) as number) > 255) {
        wide = true;
        break;
      }
    }
    // The bound before the bytes: a huge string is refused unallocated.
    if (this.at + 5 + (wide ? 2 * n : n) > MAX_HOST_VALUE_BYTES) tooLarge();
    this.u8(wide ? 6 : 5);
    this.u32(n);
    this.room(wide ? 2 * n : n);
    const b = this.bytes;
    for (let i = 0; i < n; i++) {
      const c = reflectApply(charCodeAt, s, [i]) as number;
      if (wide) {
        b[this.at++] = c & 255;
        b[this.at++] = c >>> 8;
      } else b[this.at++] = c;
    }
  }
}

/**
 * `value` as bytes, or a `HostValueRefusal`. `isProxy`: the realm's own test (the guest's
 * record of the Proxies it made, Node's `util.types.isProxy`), asked before anything else of an object.
 */
export function encodeHostValue(value: unknown, isProxy: (value: object) => boolean): Uint8Array {
  const w = new Writer();
  const open: object[] = [];
  const walk = (v: unknown, path: string): void => {
    switch (typeof v) {
      case 'undefined':
        w.u8(0);
        return;
      case 'boolean':
        w.u8(v ? 3 : 2);
        return;
      case 'number':
        w.u8(4);
        w.room(8);
        float64Bytes[0] = v;
        for (let i = 0; i < 8; i++) w.bytes[w.at++] = float64Of[LITTLE ? i : 7 - i] as number;
        return;
      case 'string':
        w.string(v);
        return;
      case 'object':
        if (v === null) {
          w.u8(1);
          return;
        }
        break;
      default:
        refuse(`${path} is a ${typeof v}`);
    }
    const o = v as object;
    if (isProxy(o)) refuse(`${path} is a Proxy`);
    const bytes = uint8Of(o);
    if (bytes !== undefined) {
      const n = reflectApply(typedArrayLength, bytes, []) as number;
      if (w.at + 5 + n > MAX_HOST_VALUE_BYTES) tooLarge();
      w.u8(7);
      w.u32(n);
      w.room(n);
      // A view's own range, read by its slots (detached: length 0).
      if (n > 0) reflectApply(uint8Set, w.bytes, [bytes, w.at]);
      w.at += n;
      return;
    }
    for (let i = 0; i < open.length; i++) if (open[i] === o) refuse(`${path} is cyclic`);
    if (open.length >= MAX_HOST_DEPTH)
      throw new HostValueRefusal(
        true,
        `${path} nests more than ${MAX_HOST_DEPTH} objects or arrays`,
      );
    const proto = getPrototypeOf(o);
    const array = isArray(o);
    if (array ? proto !== ArrayPrototype : proto !== ObjectPrototype)
      refuse(`${path} is not a plain object, an array or a Uint8Array`);
    const keys = ownKeys(o);
    const own = (key: string | symbol) => {
      const d = getOwnPropertyDescriptor(o, key) as PropertyDescriptor;
      if (!hasOwn(d, 'value')) refuse(`${path}.${StringOf(key)} is an accessor`);
      if (d.enumerable !== true && !(array && key === 'length'))
        refuse(`${path}.${StringOf(key)} is not enumerable`);
      return d.value as unknown;
    };
    // Defined, not set: an index setter on the guest's `Array.prototype` runs nothing here.
    defineProperty(open, open.length, { value: o, writable: true, configurable: true });
    if (array) {
      const length = own('length') as number;
      // Dense: exactly the indices 0..length-1, then `length`.
      if (keys.length !== length + 1) refuse(`${path} has holes or named properties`);
      for (let i = 0; i < length; i++)
        if (keys[i] !== `${i}`) refuse(`${path} has holes or named properties`);
      w.u8(8);
      w.u32(length);
      for (let i = 0; i < length; i++) walk(own(`${i}`), `${path}[${i}]`);
    } else {
      w.u8(9);
      w.u32(keys.length);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i] as string | symbol;
        if (typeof key === 'symbol') refuse(`${path} has a symbol key`);
        const item = own(key);
        w.string(key as string);
        walk(item, `${path}.${key as string}`);
      }
    }
    open.length--;
  };
  walk(value, 'value');
  return reflectApply(uint8Slice, w.bytes, [0, w.at]) as Uint8Array;
}

/** Malformed bytes: what an honest encoder never writes. */
export class HostValueMalformed extends Error {}

/**
 * The value `bytes` encode, as fresh values of this realm — or, `build` false, only their check.
 * Throws `HostValueMalformed` for anything the encoder never writes (a bad tag, a length past the
 * end, a duplicate key, nesting past the bound, trailing bytes).
 */
export function decodeHostValue(bytes: Uint8Array, build = true): unknown {
  if (bytes.byteLength > MAX_HOST_VALUE_BYTES) throw new HostValueMalformed('over the bound');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const need = (n: number): void => {
    if (n > bytes.byteLength - at) throw new HostValueMalformed('truncated');
  };
  const u32 = (): number => {
    need(4);
    const v = view.getUint32(at, true);
    at += 4;
    return v;
  };
  const string = (tag: number): string => {
    const n = u32();
    const unit = tag === 6 ? 2 : 1;
    need(n * unit);
    let s = '';
    if (!build) {
      at += n * unit;
      return s;
    }
    const codes: number[] = [];
    for (let i = 0; i < n; i++) {
      codes[codes.length] =
        unit === 2 ? view.getUint16(at + 2 * i, true) : (bytes[at + i] as number);
      if (codes.length === 8192 || i === n - 1) {
        s += reflectApply(fromCharCode, undefined, codes) as string;
        codes.length = 0;
      }
    }
    at += n * unit;
    return s;
  };
  const read = (depth: number): unknown => {
    need(1);
    const tag = bytes[at++] as number;
    switch (tag) {
      case 0:
        return undefined;
      case 1:
        return null;
      case 2:
        return false;
      case 3:
        return true;
      case 4: {
        need(8);
        const v = view.getFloat64(at, true);
        at += 8;
        return v;
      }
      case 5:
      case 6:
        return string(tag);
      case 7: {
        const n = u32();
        need(n);
        at += n;
        // Its own buffer, exact: isolated-vm copies a view's whole backing store.
        return build ? bytes.slice(at - n, at) : undefined;
      }
      case 8:
      case 9: {
        if (depth >= MAX_HOST_DEPTH) throw new HostValueMalformed('nested past the bound');
        const n = u32();
        // Every item takes a byte at least: a count past the rest is a lie.
        need(n);
        if (tag === 8) {
          const out: unknown[] = [];
          for (let i = 0; i < n; i++) {
            const item = read(depth + 1);
            if (build) out[i] = item;
          }
          return out;
        }
        const out: Record<string, unknown> = {};
        for (let i = 0; i < n; i++) {
          need(1);
          const keyTag = bytes[at++] as number;
          if (keyTag !== 5 && keyTag !== 6) throw new HostValueMalformed('key not a string');
          const key = string(keyTag);
          // Its own keys, not a `Set` beside them: a third of the time for millions of keys.
          if (build && hasOwn(out, key)) throw new HostValueMalformed('duplicate key');
          const item = read(depth + 1);
          // Defined, never set: `__proto__` is an ordinary own key.
          if (build)
            defineProperty(out, key, {
              value: item,
              writable: true,
              enumerable: true,
              configurable: true,
            });
        }
        return out;
      }
      default:
        throw new HostValueMalformed(`tag ${tag}`);
    }
  };
  const value = read(0);
  if (at !== bytes.byteLength) throw new HostValueMalformed('trailing bytes');
  return value;
}
