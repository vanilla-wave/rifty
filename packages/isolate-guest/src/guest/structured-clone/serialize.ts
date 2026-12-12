/**
 * V8 13.6 `ValueSerializer::WriteObject` (value-serializer.cc) with Node's delegate
 * (`SerializerDelegate`, node_messaging.cc) as JS (ADR-0598): the same walk, getter calls and
 * throws in the same order, into a record tree instead of a wire format (nothing leaves the isolate).
 * `deserialize.ts` builds the clone from it. Buffers are copied at their write, as V8's are.
 */
import { kCloneable, kDisallowCloneAndTransfer, kTransferable } from '@riftydev/io';
import {
  BPE,
  abByteLength,
  abDetached,
  abMaxByteLength,
  abResizable,
  abResize,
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
  nullList,
  numberValue,
  reFlagsOf,
  reSource,
  stringValue,
  symbolValue,
  taAt,
  taBuffer,
  taByteLength,
  taByteOffset,
  taTag,
  tries,
  wasmMemoryKind,
} from './kinds.ts';

type Fn = (...args: never[]) => unknown;
const ownKeys = Reflect.ownKeys;
const MapCtor = Map;
const mapGet = Map.prototype.get as Fn;
const mapSet = Map.prototype.set as Fn;
const mapHas = Map.prototype.has as Fn;
const mapForEach = Map.prototype.forEach as Fn;
const setForEach = Set.prototype.forEach as Fn;
const ArrayBufferCtor = ArrayBuffer as unknown as new (
  length: number,
  options?: { maxByteLength: number },
) => ArrayBuffer;
const Uint8ArrayCtor = Uint8Array;
const taSet = Uint8Array.prototype.set as Fn;
const hasOwn = Object.hasOwn;
const reflectSet = Reflect.set;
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
  transferHosts: Map<object, number>,
): Serialized {
  const ids = new MapCtor<unknown, Rec>();
  const hostObjects = nullList<object>();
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
        if (host.isBlobHandle(o)) {
          r.type = 'BlobHandle';
          r.handle = o;
          return r;
        }
        const mode = host.modeOf(o);
        if (mode !== undefined) return writeHost(o, r, mode);
        if (o === host.env) return writeEnv(r);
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
        r.flags = reFlagsOf(o);
        return r;
      case 'Map': {
        const entries = nullList<unknown>();
        apply(mapForEach, o, [
          (val: unknown, key: unknown) => {
            entries[entries.length] = key;
            entries[entries.length] = val;
          },
        ]);
        r.entries = entries;
        for (let i = 0; i < entries.length; i++) entries[i] = write(entries[i]);
        return r;
      }
      case 'Set': {
        const values = nullList<unknown>();
        apply(setForEach, o, [
          (val: unknown) => {
            values[values.length] = val;
          },
        ]);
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
      case 'WasmMemory': {
        if (wasmMemoryKind(o) !== 'shared') throw cannotClone(o);
        throw host.gap(
          'isolate-host.structuredClone(shared WebAssembly.Memory)',
          'a second Memory over the same memory cannot be made from JS',
        );
      }
      default:
        throw cannotClone(o);
    }
  }

  function writeProperties(o: object, keys: readonly PropertyKey[], r: Rec): void {
    const props = nullList<unknown>();
    r.props = props;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i] as PropertyKey;
      // Re-looked-up at its turn: deleted → skipped, an accessor's getter runs.
      const d = gopd(o, key);
      if (d === undefined) continue;
      const value = hasOwn(d, 'value')
        ? d.value
        : d.get === undefined
          ? undefined
          : apply(d.get, o, []);
      props[props.length] = key;
      props[props.length] = write(value);
    }
  }
  function enumerableKeys(o: object): string[] {
    const out = nullList<string>();
    const keys = ownKeys(o);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof k !== 'string') continue;
      if (gopd(o, k)?.enumerable) out[out.length] = k;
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
      if (d === undefined || !hasOwn(d, 'value') || !d.writable || !d.enumerable || !d.configurable)
        dense = false;
    }
    r.dense = dense;
    if (!dense) {
      writeProperties(a, keys, r);
      return r;
    }
    const elements = nullList<unknown>();
    r.elements = elements;
    for (let i = 0; i < length; i++) {
      const d = gopd(a, i);
      if (d === undefined) elements[elements.length] = HOLE;
      else
        elements[elements.length] = write(
          hasOwn(d, 'value') ? d.value : d.get === undefined ? undefined : apply(d.get, a, []),
        );
    }
    const rest = nullList<string>();
    // Collected after the elements, as V8's dense path does (a getter may have added one).
    const after = enumerableKeys(a);
    for (let i = 0; i < after.length; i++)
      if (!isIndex(after[i] as string)) rest[rest.length] = after[i] as string;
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
    let copy: ArrayBuffer;
    if (apply(abResizable, b, [])) {
      const max = apply(abMaxByteLength, b, []) as number;
      // V8's `WriteJSArrayBuffer` refuses resizable buffers with max_byte_length > uint32 max.
      if (max > 0xffffffff) throw cannotClone(b);
      copy = new ArrayBufferCtor(len, { maxByteLength: max });
    } else {
      copy = new ArrayBufferCtor(len);
    }
    apply(taSet, new Uint8ArrayCtor(copy), [new Uint8ArrayCtor(b as ArrayBuffer, 0, len)]);
    r.copy = copy;
    return r;
  }
  function writeView(v: object, kind: 'TypedArray' | 'DataView'): Rec {
    const r = rec('View');
    apply(mapSet, ids, [v, r]);
    const buffer = kind === 'TypedArray' ? apply(taBuffer, v, []) : apply(dvBuffer, v, []);
    r.buffer = apply(mapGet, ids, [buffer]);
    if (tries(abDetached, buffer, []) && apply(abDetached, buffer, [])) {
      // A detached resizable-buffer DataView can also fail Node's own DataCloneError check
      // (OOB against 0-length RAB); keep Node's DataCloneError for that ambiguous subset.
      if (kind === 'DataView' && apply(abResizable, buffer, [])) throw cannotClone(v);
      throw host.gap(
        'isolate-host.structuredClone(detached view over prior buffer)',
        'V8 erases a view’s byteOffset/byteLength once its buffer detaches; pure JS cannot recover them',
      );
    }
    let ctor: string;
    let off: number;
    let len: number;
    try {
      if (kind === 'TypedArray') {
        ctor = apply(taTag, v, []) as string;
        off = apply(taByteOffset, v, []) as number;
        len = apply(taByteLength, v, []) as number;
      } else {
        ctor = 'DataView';
        off = apply(dvByteOffset, v, []) as number;
        len = apply(dvByteLength, v, []) as number;
      }
    } catch {
      throw cannotClone(v);
    }
    if (kind === 'TypedArray' && isOutOfBounds(v)) throw cannotClone(v);
    r.ctor = ctor;
    r.off = off;
    r.len = len;
    r.rab = tries(abResizable, buffer, []) && !!apply(abResizable, buffer, []);
    r.tracking = isLengthTracking(v, kind, buffer as object, off, len, BPE[ctor] ?? 1);
    return r;
  }
  function writeError(e: object, r: Rec): Rec {
    // V8 reads own `message` and `cause` data descriptors before running `name`/`stack` getters.
    const messageDesc = gopd(e, 'message');
    const causeDesc = gopd(e, 'cause');
    const name = `${(e as { name?: unknown }).name as string}`;
    r.proto = hasOwn(ERROR_PROTOS, name) ? name : 'Error';
    if (messageDesc !== undefined && hasOwn(messageDesc, 'value'))
      r.message = `${messageDesc.value as string}`;
    const stack = (e as { stack?: unknown }).stack;
    if (typeof stack === 'string') r.stack = stack;
    if (causeDesc !== undefined && hasOwn(causeDesc, 'value')) {
      r.hasCause = true;
      r.cause = write(causeDesc.value);
    }
    return r;
  }
  function writeHost(o: object, r: Rec, mode: number): Rec {
    if (mode === kDisallowCloneAndTransfer || !(mode & (kCloneable | kTransferable)))
      throw host.dataCloneError('Cannot clone object of unsupported type.');
    if (mode & kTransferable) {
      const slot = apply(mapGet, transferHosts, [o]) as number | undefined;
      if (slot !== undefined) {
        r.type = 'TransferHost';
        r.index = slot;
        return r;
      }
      throw host.dataCloneError(
        'Object that needs transfer was found in message but not listed in transferList',
      );
    }
    r.type = 'Host';
    r.index = hostObjects.length;
    hostObjects[hostObjects.length] = o;
    return r;
  }
  function writeEnv(r: Rec): Rec {
    const env = host.env as Record<string, unknown>;
    const plain: Record<string, unknown> = {};
    const keys = ownKeys(env);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof k === 'string') {
        const raw = env[k];
        // Coerce primitive non-Symbol values as Node's env setter does; never invoke object
        // `toString()` / getters at clone time (runtime-js/process-env-node-prototype).
        const val =
          raw === null ||
          (typeof raw !== 'object' && typeof raw !== 'function' && typeof raw !== 'symbol')
            ? `${raw as string}`
            : raw;
        // Node's delegate assigns via `v8::Object::Set` (sloppy `[[Set]]`: invokes `Object.prototype`
        // setters, ignores non-writable inherited props, and routes `__proto__` through the setter).
        reflectSet(plain, k, val);
      }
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
 * A view built without a length over a resizable buffer follows the buffer:
 * - A tracking view always spans every whole element from `off` to `len`, so any shorter view is
 *   immediately fixed-length with zero resize.
 * - The next whole-element boundary is `nextBound = off + byteLen + bpe` (> `len`). When
 *   `nextBound <= max`, grow `b` to `nextBound` and shrink back in `finally` (never touches bytes
 *   in `[0..len)`).
 * - Only when `nextBound > max` and `byteLen > 0`, temporarily shrink to `off + byteLen - 1`
 *   (saving at most `bpe` ≤ 8 tail bytes) and restore length + tail in `finally`.
 * Never runs on `SharedArrayBuffer` (gated on `abResizable`).
 */
function isLengthTracking(
  v: object,
  kind: 'TypedArray' | 'DataView',
  b: object,
  off: number,
  byteLen: number,
  bpe: number,
): boolean {
  if (!tries(abResizable, b, []) || !apply(abResizable, b, [])) return false;
  const len = apply(abByteLength, b, []) as number;
  if (byteLen !== floor((len - off) / bpe) * bpe) return false;
  const max = apply(abMaxByteLength, b, []) as number;
  const nextBound = off + byteLen + bpe;
  if (nextBound <= max) {
    try {
      apply(abResize, b, [nextBound]);
    } catch {
      return false;
    }
    try {
      const next = (
        kind === 'TypedArray' ? apply(taByteLength, v, []) : apply(dvByteLength, v, [])
      ) as number;
      return next > byteLen;
    } finally {
      apply(abResize, b, [len]);
    }
  }
  if (byteLen === 0) return false;
  const target = off + byteLen - 1;
  const tailLen = len - target;
  const saved = new Uint8ArrayCtor(tailLen);
  apply(taSet, saved, [new Uint8ArrayCtor(b as ArrayBuffer, target, tailLen)]);
  try {
    apply(abResize, b, [target]);
  } catch {
    return false;
  }
  try {
    return kind === 'TypedArray' ? !isOutOfBounds(v) : tries(dvByteLength, v, []);
  } finally {
    apply(abResize, b, [len]);
    apply(taSet, new Uint8ArrayCtor(b as ArrayBuffer, target, tailLen), [saved]);
  }
}
