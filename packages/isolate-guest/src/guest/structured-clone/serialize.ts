/**
 * V8 13.6 `ValueSerializer::WriteObject` (value-serializer.cc) with Node's delegate
 * (`SerializerDelegate`, node_messaging.cc) as JS (ADR-0598): the same walk, getter calls and
 * throws in the same order, into a record tree instead of a wire format (nothing leaves the isolate).
 * `deserialize.ts` builds the clone from it. Buffers are copied at their write, as V8's are.
 */
import { kCloneable, kDisallowCloneAndTransfer, kTransferable } from '@riftydev/io/transfer-mode';
import {
  abByteLength,
  abDetached,
  abMaxByteLength,
  abResizable,
  apply,
  bigintValue,
  booleanValue,
  dateValue,
  describe,
  dvBuffer,
  dvByteLength,
  dvByteOffset,
  gopd,
  isProxy,
  kindOf,
  numberValue,
  reFlags,
  reSource,
  sabByteLength,
  stringValue,
  symbolValue,
  taAt,
  taBuffer,
  taByteLength,
  taByteOffset,
  taTag,
  tries,
  wasmMemoryBuffer,
} from './kinds.ts';

type Fn = (...args: never[]) => unknown;
const ownKeys = Reflect.ownKeys;
const MapCtor = Map;
const mapGet = Map.prototype.get as Fn;
const mapSet = Map.prototype.set as Fn;
const mapHas = Map.prototype.has as Fn;
const mapForEach = Map.prototype.forEach as Fn;
const setForEach = Set.prototype.forEach as Fn;
const push = Array.prototype.push as Fn;
const ArrayBufferCtor = ArrayBuffer as unknown as new (
  length: number,
  options?: { maxByteLength: number },
) => ArrayBuffer;
const Uint8ArrayCtor = Uint8Array;
const taSet = Uint8Array.prototype.set as Fn;
const abResize = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resize')?.value as Fn;
const hasOwn = Object.hasOwn;
const defineProperty = Object.defineProperty;
const floor = Math.floor;
/** The prototypes V8 restores an error to by its `name` (else `Error`). */
const ERROR_PROTOS = {
  __proto__: null,
  EvalError: 1,
  RangeError: 1,
  ReferenceError: 1,
  SyntaxError: 1,
  TypeError: 1,
  URIError: 1,
};

/** One written value; `deserialize.ts` reads each once (shared and cyclic references stay one). */
export interface Rec {
  type: string;
  [field: string]: unknown;
}
/** A missing element of a dense array (V8's `kTheHole`). */
export const HOLE: Rec = { __proto__: null, type: 'Hole' } as unknown as Rec;

/** What the guest binds: Node's host objects and its errors. */
export interface Host {
  /** The transfer mode a value carries (`transfer_mode_private_symbol`), `undefined` if none. */
  modeOf(o: object): number | undefined;
  /** A Blob's byte-store handle: a `BaseObject` Node clones (a new handle over the same entries). */
  isBlobHandle(o: object): boolean;
  /** `process.env`: Node's delegate writes a plain copy. */
  readonly env: object;
  dataCloneError(message: string): Error;
  /** A loud gap (`NotImplementedError`) for what Node clones and JS cannot. */
  gap(feature: string, hint: string): Error;
}

export interface Serialized {
  readonly root: unknown;
  /** Cloneable host objects in write order (Node's `host_objects_`), for `Finish`'s `kClone`. */
  readonly hostObjects: readonly object[];
  /** Writes a host object's `kClone` data (Node's `Finish` serializes it after the value). */
  write(value: unknown): unknown;
}

// Null-prototype: a guest setter on `Object.prototype` never sees a record field.
const rec = (type: string): Rec => ({ __proto__: null, type }) as unknown as Rec;

export function serialize(
  host: Host,
  value: unknown,
  transferMap: Map<object, number>,
): Serialized {
  const ids = new MapCtor<unknown, Rec>();
  const hostObjects: object[] = [];
  const cannotClone = (v: unknown): Error =>
    host.dataCloneError(`${describe(v)} could not be cloned.`);

  function write(v: unknown): unknown {
    switch (typeof v) {
      case 'undefined':
      case 'boolean':
      case 'number':
      case 'string':
      case 'bigint':
        return v;
      case 'symbol':
        throw cannotClone(v);
      default:
        break;
    }
    if (v === null) return v;
    const seen = apply(mapGet, ids, [v]) as Rec | undefined;
    if (seen !== undefined) return seen;
    if (typeof v === 'function' || isProxy(v)) {
      apply(mapSet, ids, [v, rec('none')]);
      throw cannotClone(v);
    }
    const o = v as object;
    const kind = kindOf(o);
    if (kind === 'TypedArray' || kind === 'DataView') {
      write(kind === 'TypedArray' ? apply(taBuffer, o, []) : apply(dvBuffer, o, []));
      return writeView(o, kind);
    }
    const r = rec(kind);
    apply(mapSet, ids, [o, r]);
    switch (kind) {
      case 'Array':
        return writeArray(o as unknown[], r);
      case 'Object': {
        if (o === host.env) return writeEnv(r);
        if (host.isBlobHandle(o)) {
          r.type = 'BlobHandle';
          r.handle = o;
          return r;
        }
        const mode = host.modeOf(o);
        if (mode !== undefined) return writeHost(o, r, mode);
        writeProperties(o, enumerableKeys(o), r);
        return r;
      }
      case 'Date':
        r.time = apply(dateValue, o, []);
        return r;
      case 'Wrapper':
        return writeWrapper(o, r);
      case 'RegExp':
        r.source = apply(reSource, o, []);
        r.flags = apply(reFlags, o, []);
        return r;
      case 'Map': {
        const entries: unknown[] = [];
        apply(mapForEach, o, [(val: unknown, key: unknown) => apply(push, entries, [key, val])]);
        r.entries = entries;
        for (let i = 0; i < entries.length; i++) entries[i] = write(entries[i]);
        return r;
      }
      case 'Set': {
        const values: unknown[] = [];
        apply(setForEach, o, [(val: unknown) => apply(push, values, [val])]);
        r.values = values;
        for (let i = 0; i < values.length; i++) values[i] = write(values[i]);
        return r;
      }
      case 'ArrayBuffer':
        return writeArrayBuffer(o, r);
      case 'SharedArrayBuffer':
        // Declared: the clone is this object (V8: a new one over the same memory; JS cannot make one).
        r.sab = o;
        return r;
      case 'Error': {
        const mode = host.modeOf(o);
        if (mode !== undefined) return writeHost(o, r, mode);
        return writeError(o, r);
      }
      case 'WasmModule':
        throw host.gap(
          'isolate-host.structuredClone(WebAssembly.Module)',
          'a compiled module cannot be shared from JS',
        );
      case 'WasmMemory':
        if (!tries(sabByteLength, apply(wasmMemoryBuffer, o, []), [])) throw cannotClone(o);
        throw host.gap(
          'isolate-host.structuredClone(shared WebAssembly.Memory)',
          'a second Memory over the same memory cannot be made from JS',
        );
      default:
        throw cannotClone(o);
    }
  }

  function writeProperties(o: object, keys: readonly PropertyKey[], r: Rec): void {
    const props: unknown[] = [];
    r.props = props;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i] as PropertyKey;
      // Re-looked-up at its turn: deleted → skipped, an accessor's getter runs.
      const d = gopd(o, key);
      if (d === undefined) continue;
      const value = 'value' in d ? d.value : d.get === undefined ? undefined : apply(d.get, o, []);
      apply(push, props, [key, write(value)]);
    }
  }
  function enumerableKeys(o: object): string[] {
    const out: string[] = [];
    const keys = ownKeys(o);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof k !== 'string') continue;
      if (gopd(o, k)?.enumerable) apply(push, out, [k]);
    }
    return out;
  }
  const isIndex = (k: string): boolean => {
    const n = +k;
    return `${n}` === k && n >= 0 && n < 4294967295 && floor(n) === n;
  };
  function writeArray(a: unknown[], r: Rec): Rec {
    const length = a.length;
    r.length = length;
    const keys = enumerableKeys(a);
    // V8 writes densely when the elements are fast and packed; seen from JS: every index own, a
    // plain writable enumerable configurable data property.
    let indexCount = 0;
    const own = ownKeys(a);
    for (let i = 0; i < own.length; i++) {
      const k = own[i];
      if (typeof k === 'string' && isIndex(k)) indexCount++;
    }
    let dense = indexCount === length;
    for (let i = 0; dense && i < length; i++) {
      const d = gopd(a, i);
      if (d === undefined || !('value' in d) || !d.writable || !d.enumerable || !d.configurable)
        dense = false;
    }
    r.dense = dense;
    if (!dense) {
      writeProperties(a, keys, r);
      return r;
    }
    const elements: unknown[] = [];
    r.elements = elements;
    for (let i = 0; i < length; i++) {
      const d = gopd(a, i);
      if (d === undefined) apply(push, elements, [HOLE]);
      else
        apply(push, elements, [
          write('value' in d ? d.value : d.get === undefined ? undefined : apply(d.get, a, [])),
        ]);
    }
    const rest: string[] = [];
    // Collected after the elements, as V8's dense path does (a getter may have added one).
    const after = enumerableKeys(a);
    for (let i = 0; i < after.length; i++)
      if (!isIndex(after[i] as string)) apply(push, rest, [after[i]]);
    writeProperties(a, rest, r);
    return r;
  }
  function writeWrapper(v: object, r: Rec): Rec {
    if (tries(symbolValue, v, [])) throw cannotClone(v);
    const unwrap = [numberValue, stringValue, booleanValue, bigintValue];
    for (let i = 0; i < unwrap.length; i++) {
      const f = unwrap[i] as Fn;
      if (tries(f, v, [])) {
        r.value = apply(f, v, []);
        return r;
      }
    }
    throw cannotClone(v);
  }
  function writeArrayBuffer(b: object, r: Rec): Rec {
    if (apply(mapHas, transferMap, [b])) {
      r.transfer = apply(mapGet, transferMap, [b]);
      return r;
    }
    if (apply(abDetached, b, []))
      throw host.dataCloneError('An ArrayBuffer is detached and could not be cloned.');
    const len = apply(abByteLength, b, []) as number;
    const copy = apply(abResizable, b, [])
      ? new ArrayBufferCtor(len, { maxByteLength: apply(abMaxByteLength, b, []) as number })
      : new ArrayBufferCtor(len);
    apply(taSet, new Uint8ArrayCtor(copy), [new Uint8ArrayCtor(b as ArrayBuffer, 0, len)]);
    r.copy = copy;
    return r;
  }
  function writeView(v: object, kind: 'TypedArray' | 'DataView'): Rec {
    const r = rec('View');
    apply(mapSet, ids, [v, r]);
    const buffer = kind === 'TypedArray' ? apply(taBuffer, v, []) : apply(dvBuffer, v, []);
    r.buffer = apply(mapGet, ids, [buffer]);
    try {
      if (kind === 'TypedArray') {
        r.ctor = apply(taTag, v, []);
        r.off = apply(taByteOffset, v, []);
        r.len = apply(taByteLength, v, []);
      } else {
        r.ctor = 'DataView';
        r.off = apply(dvByteOffset, v, []);
        r.len = apply(dvByteLength, v, []);
      }
    } catch {
      throw cannotClone(v);
    }
    if (kind === 'TypedArray' && isOutOfBounds(v)) throw cannotClone(v);
    r.tracking = isLengthTracking(v, kind, buffer as object);
    return r;
  }
  function writeError(e: object, r: Rec): Rec {
    const messageDesc = gopd(e, 'message');
    const causeDesc = gopd(e, 'cause');
    const name = `${(e as { name?: unknown }).name as string}`;
    r.proto = hasOwn(ERROR_PROTOS, name) ? name : 'Error';
    if (messageDesc !== undefined && 'value' in messageDesc)
      r.message = `${messageDesc.value as string}`;
    const stack = (e as { stack?: unknown }).stack;
    if (typeof stack === 'string') r.stack = stack;
    if (causeDesc !== undefined && 'value' in causeDesc) {
      r.hasCause = true;
      r.cause = write(causeDesc.value);
    }
    return r;
  }
  function writeHost(o: object, r: Rec, mode: number): Rec {
    if (mode === kDisallowCloneAndTransfer || !(mode & (kCloneable | kTransferable)))
      throw host.dataCloneError('Cannot clone object of unsupported type.');
    if (mode & kTransferable)
      throw host.dataCloneError(
        'Object that needs transfer was found in message but not listed in transferList',
      );
    r.type = 'Host';
    r.index = hostObjects.length;
    apply(push, hostObjects, [o]);
    return r;
  }
  function writeEnv(r: Rec): Rec {
    const env = host.env as Record<string, unknown>;
    const plain: Record<string, unknown> = {};
    const keys = ownKeys(env);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof k === 'string')
        defineProperty(plain, k, {
          value: env[k],
          writable: true,
          enumerable: true,
          configurable: true,
        });
    }
    r.type = 'Alias';
    r.to = write(plain);
    return r;
  }

  const root = write(value);
  return { root, hostObjects, write };
}

/** A view past its buffer's end (a shrunk resizable buffer): `at` throws only there. */
function isOutOfBounds(v: object): boolean {
  return !tries(taAt, v, [0]);
}

/**
 * A view built without a length over a resizable buffer follows the buffer: resize it by one byte
 * and back (no guest code runs in between) and see whether the view's length moved.
 */
function isLengthTracking(v: object, kind: 'TypedArray' | 'DataView', b: object): boolean {
  if (!tries(abResizable, b, []) || !apply(abResizable, b, [])) return false;
  const len = apply(abByteLength, b, []) as number;
  const max = apply(abMaxByteLength, b, []) as number;
  const size = (): number =>
    (kind === 'TypedArray' ? apply(taByteLength, v, []) : apply(dvByteLength, v, [])) as number;
  const before = size();
  if (len < max) {
    apply(abResize, b, [len + 1]);
    const after = size();
    apply(abResize, b, [len]);
    return after !== before;
  }
  if (len === 0) return false;
  const last = new Uint8ArrayCtor(b as ArrayBuffer, len - 1, 1)[0] as number;
  apply(abResize, b, [len - 1]);
  let after: number;
  try {
    after = size();
  } catch {
    after = -1;
  }
  apply(abResize, b, [len]);
  new Uint8ArrayCtor(b as ArrayBuffer, len - 1, 1)[0] = last;
  return after !== before && after !== -1;
}
