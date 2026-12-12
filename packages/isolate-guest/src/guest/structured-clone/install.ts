/**
 * The isolate guest's `structuredClone` and `worker_threads` marks (ADR-0598, lifts ADR-0557 §5's
 * `structuredClone`): Node v24.16.0's `internal/worker/js_transferable` (generated, the wrapper and
 * `setup`) over `nativeStructuredClone`, Node's `Message::Serialize`/`Deserialize` (node_messaging.cc)
 * as JS: the transfer list checked first, the value written (`serialize.ts`), the listed buffers
 * detached, each cloneable host object's `kClone` data written, then the clone read back
 * (`deserialize.ts`) with Node's own classes' `deserializeInfo`/`kDeserialize`.
 */
import {
  kCloneable,
  kDisallowCloneAndTransfer,
  kTransferable,
  markAsUntransferable as markUntransferable,
  isMarkedAsUntransferable as markedUntransferable,
  transferModeOf,
  markAsUncloneable as uncloneable,
} from '@riftydev/io';
import { notImplemented } from '../loud.ts';
import { blobHandles } from '../node-blob/byte-store.ts';
import { codes } from '../node-errors.ts';
import {
  customInspectSymbol,
  jsTransferable,
  kEmptyObject,
  kEnumerableProperty,
} from '../node-internal.ts';
import { DOMException } from '../web-shim.ts';
import { deserializer } from './deserialize.ts';
import createNodeTransferable from './generated/node-transferable.js';
import {
  abByteLength,
  abDetached,
  abTransfer,
  apply,
  hasPropertyInChain,
  isProxy,
  nullList,
  tries,
} from './kinds.ts';
import { type Host, serialize } from './serialize.ts';

type Fn = (...args: never[]) => unknown;
const MapCtor = Map;
const mapHas = Map.prototype.has as Fn;
const mapSet = Map.prototype.set as Fn;
const ArrayBufferCtor = ArrayBuffer;
const TypeErrorCtor = TypeError;
const StringSplit = String.prototype.split as Fn;
const toWellFormed = (String.prototype as unknown as { toWellFormed: Fn }).toWellFormed;
const isObjectLike = (v: unknown): v is object =>
  (typeof v === 'object' && v !== null) || typeof v === 'function';
const dataCloneError = (message: string): Error => new DOMException(message, 'DataCloneError');

/** Node's `primordials` `js_transferable.js` reads. */
const primordials = Object.freeze({
  __proto__: null,
  Error,
  StringPrototypeSplit: (s: string, sep: string, limit: number) =>
    apply(StringSplit, s, [sep, limit]),
});

interface CloneData {
  readonly data: unknown;
  readonly info: string;
}

/** Node's `JSTransferable::CloneForMessaging`: `this[kClone]()` → `{ data, deserializeInfo }`. */
function cloneData(o: object): CloneData | undefined {
  const method = (o as Record<symbol, unknown>)[jsTransferable.kClone];
  if (typeof method !== 'function') return undefined;
  const result = apply(method as Fn, o, []);
  if (!isObjectLike(result)) return undefined;
  const data = (result as { data?: unknown }).data;
  // Read `deserializeInfo` outside try/catch so a throwing getter propagates as Node does;
  // catch only V8 `Utf8Value` string conversion (lone surrogates → U+FFFD, failed ToString → '').
  const rawInfo = (result as { deserializeInfo?: unknown }).deserializeInfo;
  let info = '';
  try {
    info = apply(toWellFormed, `${rawInfo as string}`, []) as string;
  } catch {
    info = '';
  }
  return { data, info };
}

export interface NodeModules {
  readonly webidl: unknown;
  readonly blob: unknown;
  readonly file: unknown;
}

/**
 * Evaluates Node's `js_transferable.js` over node-blob's `internal/webidl` (once per run, with the
 * other Node files) and installs the global as Node's: a data property, writable, enumerable,
 * configurable. `process.env` is read now (Node's delegate writes it as a plain object).
 */
export function installStructuredClone(
  modules: NodeModules,
  env: object,
  fileHandleState: (o: object) => 'none' | 'closed' | 'in-use' | 'open',
  isWasmBuffer: (v: unknown) => boolean,
): void {
  let createObject: ((info: string) => object) | undefined;
  const host: Host = {
    modeOf: transferModeOf,
    isBlobHandle: blobHandles.is,
    env,
    dataCloneError,
    gap: notImplemented,
  };

  function nativeStructuredClone(
    value: unknown,
    options: { transfer: readonly unknown[] },
  ): unknown {
    const transfer = options.transfer;
    const transferMap = new MapCtor<object, number>();
    const transferHandles = new MapCtor<object, true>();
    const buffers = nullList<object>();
    const fileHandles = nullList<object>();
    for (let i = 0; i < transfer.length; i++) {
      const entry = transfer[i];
      if (!isObjectLike(entry)) throw dataCloneError('Found invalid value in transferList.');
      if (markedUntransferable(entry))
        throw dataCloneError('Cannot transfer object of unsupported type.');
      if (tries(abByteLength as Fn, entry, [])) {
        if (apply(abDetached as Fn, entry, []) || isWasmBuffer(entry))
          throw dataCloneError('Cannot transfer object of unsupported type.');
        if (apply(mapHas, transferMap, [entry]))
          throw dataCloneError('Transfer list contains duplicate ArrayBuffer');
        apply(mapSet, transferMap, [entry, buffers.length]);
        buffers[buffers.length] = entry;
        continue;
      }
      if (transferModeOf(entry) !== kTransferable)
        throw dataCloneError('Found invalid value in transferList.');
      const listFn = (entry as Record<symbol, unknown>)[jsTransferable.kTransferList];
      if (typeof listFn === 'function') apply(listFn as Fn, entry, []);
      if (fileHandleState(entry) !== 'none') {
        if (apply(mapHas, transferHandles, [entry]))
          throw dataCloneError('Transfer list contains duplicate FileHandle');
        apply(mapSet, transferHandles, [entry, true]);
        fileHandles[fileHandles.length] = entry;
        continue;
      }
      throw dataCloneError('Cannot transfer object of unsupported type.');
    }
    const written = serialize(host, value, transferMap, transferHandles);
    // Execute FileHandle transfers after full transfer-list validation and value serialization:
    // if an unmodified open FileHandle would hit our ceiling first, throw before detaching any
    // ArrayBuffer; if a user-defined `kTransfer` hook, in-use handle, or closed handle runs first,
    // detach buffers and match Node's observable order and errors.
    let firstHandleAction: 'none' | 'ceiling' | 'node' = 'none';
    for (let i = 0; i < fileHandles.length; i++) {
      const fh = fileHandles[i] as object;
      if (hasPropertyInChain(fh, jsTransferable.kTransfer)) {
        firstHandleAction = 'node';
        break;
      }
      const state = fileHandleState(fh);
      if (state === 'open') {
        firstHandleAction = 'ceiling';
        break;
      }
      if (state === 'in-use' || state === 'closed') {
        firstHandleAction = 'node';
        break;
      }
    }
    if (firstHandleAction === 'ceiling') {
      // Node moves the fd to the clone; no consumer needs it in one isolate (ADR-0598).
      throw notImplemented(
        'isolate-host.structuredClone.transfer(FileHandle)',
        'no FileHandle transfer in the rifty isolate host, ADR-0598',
      );
    }
    const transferred = nullList<ArrayBuffer>();
    for (let i = 0; i < buffers.length; i++) {
      const b = buffers[i] as object;
      if (apply(abDetached as Fn, b, [])) {
        transferred[transferred.length] = new ArrayBufferCtor(0);
      } else {
        if (markedUntransferable(b))
          throw new TypeErrorCtor("Provided key doesn't match [[ArrayBufferDetachKey]]");
        transferred[transferred.length] = apply(abTransfer, b, []) as ArrayBuffer;
      }
    }
    if (fileHandles.length > 0) {
      const fh = fileHandles[0] as object;
      if (hasPropertyInChain(fh, jsTransferable.kTransfer)) {
        const transferFn = (fh as Record<symbol, unknown>)[jsTransferable.kTransfer];
        if (typeof transferFn === 'function') apply(transferFn as Fn, fh, []);
      }
      const state = fileHandleState(fh);
      if (state === 'in-use') throw dataCloneError('Cannot transfer FileHandle while in use');
      if (state === 'closed') throw dataCloneError('Cannot clone object of unsupported type.');
      throw notImplemented(
        'isolate-host.structuredClone.transfer(FileHandle)',
        'no FileHandle transfer in the rifty isolate host, ADR-0598',
      );
    }
    // Node's `SerializerDelegate::Finish`: in one loop (a `kClone`'s data may discover more hosts),
    // call `kClone` and write its data immediately.
    const clones = nullList<CloneData>();
    const datas = nullList<unknown>();
    for (let i = 0; i < written.hostObjects.length; i++) {
      const c = cloneData(written.hostObjects[i] as object);
      if (c === undefined) return undefined;
      clones[clones.length] = c;
      datas[datas.length] = written.write(c.data);
    }
    // Node's `Message::Deserialize`: host objects first, the value, then each `kDeserialize(data)`.
    const hosts = nullList<object>();
    for (let i = 0; i < clones.length; i++)
      hosts[hosts.length] = (createObject as (info: string) => object)(
        (clones[i] as CloneData).info,
      );
    const read = deserializer({ transferred, hosts, cloneBlobHandle: blobHandles.clone });
    const result = read(written.root);
    for (let i = 0; i < hosts.length; i++) {
      const target = hosts[i] as Record<symbol, unknown>;
      const data = read(datas[i]);
      const fn = target[jsTransferable.kDeserialize];
      if (typeof fn === 'function') apply(fn as Fn, target, [data]);
    }
    return result;
  }

  const internal: Readonly<Record<string, unknown>> = {
    __proto__: null,
    'internal/errors': { codes },
    'internal/webidl': modules.webidl,
    // `setup`'s deserializer factory: the `deserializeInfo` modules of the guest's cloneable classes
    // plus the real guest `internal/util` and `internal/worker/js_transferable` bindings.
    'internal/blob': modules.blob,
    'internal/file': modules.file,
    'internal/util': {
      customInspectSymbol,
      kEmptyObject,
      kEnumerableProperty,
      lazyDOMException: (message: string, name: string) => new DOMException(message, name),
    },
    'internal/worker/clone_dom_exception': { DOMException },
    'internal/worker/js_transferable': jsTransferable,
  } as unknown as Readonly<Record<string, unknown>>;
  const bindings: Readonly<Record<string, unknown>> = {
    __proto__: null,
    symbols: {
      messaging_deserialize_symbol: jsTransferable.kDeserialize,
      messaging_transfer_symbol: jsTransferable.kTransfer,
      messaging_clone_symbol: jsTransferable.kClone,
      messaging_transfer_list_symbol: jsTransferable.kTransferList,
    },
    messaging: {
      setDeserializerCreateObjectFunction(fn: (info: string) => object): void {
        createObject = fn;
      },
      structuredClone: nativeStructuredClone,
    },
    // Not written: the guest's classes mark through io's `markTransferMode` (`node-internal.ts`);
    // this file's own `markTransferMode` export is not handed out.
    util: {
      privateSymbols: { transfer_mode_private_symbol: Symbol('transfer_mode_private_symbol') },
      constants: { kDisallowCloneAndTransfer, kTransferable, kCloneable },
    },
  } as unknown as Readonly<Record<string, unknown>>;
  const bound = (table: Readonly<Record<string, unknown>>, id: string): unknown => {
    if (!(id in table)) throw new TypeErrorCtor(`Missing internal module '${id}'`);
    return table[id];
  };
  const transferable = createNodeTransferable(
    primordials,
    (id) => bound(bindings, id),
    (id) => bound(internal, id),
  );
  transferable.setup();
  Object.defineProperty(globalThis, 'structuredClone', {
    value: transferable.structuredClone,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/** `worker_threads.markAsUncloneable` (Node's `internal/worker/io.js`). */
export function markAsUncloneable(obj: unknown): void {
  if (isProxy(obj)) throw new TypeErrorCtor('Cannot pass private property name to proxy trap');
  uncloneable(obj);
}
/** `worker_threads.markAsUntransferable` (Node's `internal/buffer.js`; an ArrayBuffer's detach key: io's guard). */
export function markAsUntransferable(obj: unknown): void {
  if (isProxy(obj)) throw new TypeErrorCtor('Cannot pass private property name to proxy trap');
  markUntransferable(obj);
}
/** `worker_threads.isMarkedAsUntransferable` (Node's `internal/buffer.js`). */
export function isMarkedAsUntransferable(obj: unknown): boolean {
  return markedUntransferable(obj);
}
