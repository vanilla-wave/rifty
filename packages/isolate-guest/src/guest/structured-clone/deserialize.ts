/**
 * V8 13.6 `ValueDeserializer` over `serialize.ts`'s records, in Node's `Message::Deserialize` order
 * (ADR-0598): host objects first (`deserializeInfo` → `new Ctor()`), then the value, then each host
 * object's `kDeserialize(data)`. Each record becomes one object, so shared and cyclic references
 * stay shared.
 */
import { abByteLength, abDetached, abResizable, sabByteLength, tries } from './kinds.ts';
import { HOLE, type Rec } from './serialize.ts';

type Fn = (...args: never[]) => unknown;
const apply = Reflect.apply as (fn: Fn, self: unknown, args: readonly unknown[]) => unknown;
const defineProperty = Object.defineProperty;
const ErrorCtor = Error;
const ObjectCtor = Object;
const MapCtor = Map;
const SetCtor = Set;
const DateCtor = Date;
const RegExpCtor = RegExp;
const DataViewCtor = DataView;
// ES2025, not in the ES2022 lib; guarded if absent in a custom embedder.
declare const Float16Array: unknown;
const mapGet = Map.prototype.get as Fn;
const mapSet = Map.prototype.set as Fn;
const setAdd = Set.prototype.add as Fn;
const ERRORS: Readonly<Record<string, ErrorConstructor>> = {
  __proto__: null,
  Error,
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
} as unknown as Readonly<Record<string, ErrorConstructor>>;
type ViewCtor = new (buffer: ArrayBufferLike, byteOffset?: number, length?: number) => object;
const VIEWS: Readonly<Record<string, ViewCtor & { BYTES_PER_ELEMENT?: number }>> = {
  __proto__: null,
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float16Array: typeof Float16Array === 'function' ? Float16Array : undefined,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
  DataView,
} as unknown as Readonly<Record<string, ViewCtor & { BYTES_PER_ELEMENT?: number }>>;
const data = (value: unknown): PropertyDescriptor =>
  ({
    __proto__: null,
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  }) as PropertyDescriptor;

export interface Materials {
  /** Transfer-list buffers, detached from their source, by index. */
  readonly transferred: readonly ArrayBuffer[];
  /** Host objects made by `deserializeInfo`: transferred hosts `[0..transferHostCount-1]`, then cloned hosts. */
  readonly hosts: readonly object[];
  readonly transferHostCount: number;
  /** A Blob handle's clone: a new handle over the same entries (Node's blob `BaseObject`). */
  cloneBlobHandle(handle: object): object;
}

export function deserializer(m: Materials): (r: unknown) => unknown {
  const made = new MapCtor<Rec, unknown>();
  function setProps(o: object, props: readonly unknown[]): void {
    for (let i = 0; i < props.length; i += 2)
      defineProperty(o, props[i] as PropertyKey, data(read(props[i + 1])));
  }
  function read(value: unknown): unknown {
    if (typeof value !== 'object' || value === null) return value;
    const r = value as Rec;
    if (r === HOLE) return undefined;
    const done = apply(mapGet, made, [r]);
    if (done !== undefined) return done;
    let o: unknown;
    switch (r.type) {
      case 'Object':
        o = {};
        apply(mapSet, made, [r, o]);
        setProps(o as object, r.props as unknown[]);
        return o;
      case 'Array': {
        const a: unknown[] = [];
        apply(mapSet, made, [r, a]);
        a.length = r.length as number;
        if (r.dense) {
          const elements = r.elements as unknown[];
          for (let i = 0; i < elements.length; i++)
            if (elements[i] !== HOLE) defineProperty(a, i, data(read(elements[i])));
        }
        setProps(a, r.props as unknown[]);
        return a;
      }
      case 'Date':
        o = new DateCtor(r.time as number);
        break;
      case 'RegExp':
        o = new RegExpCtor(r.source as string, r.flags as string);
        break;
      case 'Wrapper':
        o = ObjectCtor(r.value);
        break;
      case 'Map': {
        const map = new MapCtor();
        apply(mapSet, made, [r, map]);
        const entries = r.entries as unknown[];
        for (let i = 0; i < entries.length; i += 2)
          apply(mapSet, map, [read(entries[i]), read(entries[i + 1])]);
        return map;
      }
      case 'Set': {
        const set = new SetCtor();
        apply(mapSet, made, [r, set]);
        const values = r.values as unknown[];
        for (let i = 0; i < values.length; i++) apply(setAdd, set, [read(values[i])]);
        return set;
      }
      case 'ArrayBuffer':
        o = r.transfer !== undefined ? m.transferred[r.transfer as number] : r.copy;
        break;
      case 'SharedArrayBuffer':
        o = r.sab;
        break;
      case 'View': {
        const b = read(r.buffer) as ArrayBuffer;
        const C = VIEWS[r.ctor as string] as ViewCtor & { BYTES_PER_ELEMENT?: number };
        const off = r.off as number;
        const len = r.len as number;
        const isAb = tries(abByteLength, b, []);
        const bLen = (isAb ? apply(abByteLength, b, []) : apply(sabByteLength, b, [])) as number;
        if (
          (isAb && apply(abDetached, b, [])) ||
          (r.rab && !(isAb && apply(abResizable, b, []))) ||
          off > bLen ||
          (!r.tracking && off + len > bLen)
        )
          throw new ErrorCtor('Unable to deserialize cloned data.');
        try {
          if (r.tracking) o = new C(b, off);
          else if (C === DataViewCtor) o = new C(b, off, len);
          else o = new C(b, off, len / (C.BYTES_PER_ELEMENT as number));
        } catch {
          throw new ErrorCtor('Unable to deserialize cloned data.');
        }
        break;
      }
      case 'Error': {
        const C = ERRORS[r.proto as string] as ErrorConstructor;
        const e = r.message === undefined ? new C() : new C(r.message as string);
        apply(mapSet, made, [r, e]);
        // V8 sets the stack it read (an absent one keeps the accessor, its value undefined).
        e.stack = r.stack as string;
        if (r.hasCause)
          defineProperty(e, 'cause', {
            __proto__: null,
            value: read(r.cause),
            writable: true,
            enumerable: false,
            configurable: true,
          } as PropertyDescriptor);
        return e;
      }
      case 'TransferHost':
        o = m.hosts[r.index as number];
        break;
      case 'Host':
        o = m.hosts[m.transferHostCount + (r.index as number)];
        break;
      case 'BlobHandle':
        o = m.cloneBlobHandle(r.handle as object);
        break;
      case 'Alias':
        o = read(r.to);
        break;
      default:
        throw new ErrorCtor(`structuredClone: unknown record ${r.type}`);
    }
    apply(mapSet, made, [r, o]);
    return o;
  }
  return read;
}
