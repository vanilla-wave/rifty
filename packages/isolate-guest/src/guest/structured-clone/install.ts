/**
 * The isolate guest's `structuredClone` and `worker_threads` marks (ADR-0598, lifts ADR-0557 §5's
 * `structuredClone`): Node v24.16.0's `internal/worker/js_transferable` (generated, the wrapper and
 * `setup`) over `nativeStructuredClone`, Node's `Message::Serialize`/`Deserialize` (node_messaging.cc)
 * as JS: the transfer list checked first, the value written (`serialize.ts`), the listed buffers
 * detached, each cloneable host object's `kClone` data written, then the clone read back
 * (`deserialize.ts`) with Node's own classes' `deserializeInfo`/`kDeserialize`.
 */
import {
  isNodeBuiltinSpecifier,
  kCloneable,
  kDisallowCloneAndTransfer,
  kTransferable,
  loadBuiltin,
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
  dataProperty,
  isArray,
  isProxy,
  nullList,
  transferDuplicateName,
  tries,
} from './kinds.ts';
import { type Host, serialize } from './serialize.ts';

type Fn = (...args: never[]) => unknown;
const realm = globalThis;
const defineProperty = Object.defineProperty;
const freeze = Object.freeze;
const MapCtor = Map;
const mapHas = Map.prototype.has as Fn;
const mapSet = Map.prototype.set as Fn;
const ArrayBufferCtor = ArrayBuffer;
const TypeErrorCtor = TypeError;
const ErrorCtor = Error;
const SymbolCtor = Symbol;
const StringSplit = String.prototype.split as Fn;
const toWellFormed = (String.prototype as unknown as { toWellFormed: Fn }).toWellFormed;
const isObjectLike = (v: unknown): v is object =>
  (typeof v === 'object' && v !== null) || typeof v === 'function';
const dataCloneError = (message: string): Error => new DOMException(message, 'DataCloneError');

/** Node's `primordials` `js_transferable.js` reads. */
const primordials = freeze({
  __proto__: null,
  Error: ErrorCtor,
  StringPrototypeSplit: (s: string, sep: string, limit: number) =>
    apply(StringSplit, s, [sep, limit]),
});

interface CloneData {
  readonly data: unknown;
  readonly info: string;
}

/** Node's `JSTransferable::TransferForMessaging` / `CloneForMessaging`: `this[key]()` → `{ data, deserializeInfo }`. */
function hostData(o: object, key: symbol): CloneData | undefined {
  const method = (o as Record<symbol, unknown>)[key];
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
  readonly url: unknown;
  readonly abortController: unknown;
  readonly eventTarget: unknown;
  readonly fsPromises: unknown;
  readonly fileHandleProto: object;
  readonly encoding: unknown;
  readonly validators: unknown;
  readonly streamsReadable: () => unknown;
}

export interface FileHandleHooks {
  readonly isBrand: (o: unknown) => boolean;
  readonly isUnmodifiedIdleOpen: (o: unknown) => boolean;
  readonly executeDefaultTransfer: (
    o: unknown,
    onInUse: () => never,
    onClosed: () => never,
    onOpen: () => never,
  ) => never;
}

/**
 * Evaluates Node's `js_transferable.js` over node-blob's `internal/webidl` (once per run, with the
 * other Node files) and installs the global as Node's: a data property, writable, enumerable,
 * configurable. `process.env` is read now (Node's delegate writes it as a plain object).
 */
export function installStructuredClone(
  modules: NodeModules,
  env: object,
  fileHandle: FileHandleHooks,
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

  const defaultFileHandleTransfer = function (this: unknown): never {
    return fileHandle.executeDefaultTransfer(
      this,
      () => {
        throw dataCloneError('Cannot transfer FileHandle while in use');
      },
      () => {
        throw dataCloneError('Cannot clone object of unsupported type.');
      },
      () => {
        // Node moves the fd to the clone; no consumer needs it in one isolate (ADR-0598).
        throw notImplemented(
          'isolate-host.structuredClone.transfer(FileHandle)',
          'no FileHandle transfer in the rifty isolate host, ADR-0598',
        );
      },
    );
  };
  const defaultFileHandleTransferList = (): readonly unknown[] => [];
  defineProperty(modules.fileHandleProto, jsTransferable.kTransfer, {
    __proto__: null,
    value: defaultFileHandleTransfer,
    writable: true,
    enumerable: false,
    configurable: true,
  } as PropertyDescriptor);
  defineProperty(modules.fileHandleProto, jsTransferable.kTransferList, {
    __proto__: null,
    value: defaultFileHandleTransferList,
    writable: true,
    enumerable: false,
    configurable: true,
  } as PropertyDescriptor);

  function nativeStructuredClone(
    value: unknown,
    options: { transfer: readonly unknown[] },
  ): unknown {
    // Phase 1: side-effect-free explicit transfer-list validation (private brands only;
    // never read `entry[kRefs]` or call `entry[kTransferList]` here).
    const transfer = options.transfer;
    const transferMap = new MapCtor<object, number>();
    const transferHostMap = new MapCtor<object, number>();
    const buffers = nullList<object>();
    const transferHosts = nullList<object>();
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
      if (!fileHandle.isBrand(entry))
        throw dataCloneError('Cannot transfer object of unsupported type.');
      if (apply(mapHas, transferHostMap, [entry]))
        throw dataCloneError(`Transfer list contains duplicate ${transferDuplicateName(entry)}`);
      apply(mapSet, transferHostMap, [entry, transferHosts.length]);
      transferHosts[transferHosts.length] = entry;
    }
    // Phase 2 (`AddNestedHostObjects`): BFS over transfer hosts calling `kTransferList`.
    // Guard `isProxy(nested)` (V8 `Value::IsArray()` is false for Proxies), read all elements
    // tracking dynamic `nested.length` first (so throwing getters take precedence over duplicates
    // and appended entries are seen), then admit all host objects (`transferModeOf !== undefined`).
    for (let i = 0; i < transferHosts.length; i++) {
      const h = transferHosts[i] as object;
      const listFn = (h as Record<symbol, unknown>)[jsTransferable.kTransferList];
      if (typeof listFn !== 'function') continue;
      const nested = apply(listFn as Fn, h, []);
      if (isProxy(nested) || !isArray(nested)) continue;
      const items = nullList<unknown>();
      for (let j = 0; j < nested.length; j++) items[items.length] = nested[j];
      for (let j = 0; j < items.length; j++) {
        const item = items[j];
        if (!isObjectLike(item) || transferModeOf(item) === undefined) continue;
        if (apply(mapHas, transferHostMap, [item]))
          throw dataCloneError('The transfer list is invalid.');
        apply(mapSet, transferHostMap, [item, transferHosts.length]);
        transferHosts[transferHosts.length] = item;
      }
    }
    // Phase 3: serialize `value` (`TransferHost` slots reference `transferHostMap`).
    const written = serialize(host, value, transferMap, transferHostMap);
    // Phase 4: pre-detach atomic ceiling check for an unmodified idle-open first FileHandle
    // (when no earlier transfer hook/state runs first), buffer detach, then uniform `kTransfer`/`kClone`.
    if (
      transferHosts.length > 0 &&
      dataProperty(transferHosts[0] as object, jsTransferable.kTransfer) ===
        defaultFileHandleTransfer &&
      fileHandle.isUnmodifiedIdleOpen(transferHosts[0] as object)
    ) {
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
    // Node's `SerializerDelegate::Finish`: transferred hosts first (`kTransfer`), then cloneable
    // hosts (`kClone`, including any hosts discovered while writing a `kTransfer`/`kClone` data).
    const clones = nullList<CloneData>();
    const datas = nullList<unknown>();
    for (let i = 0; i < transferHosts.length; i++) {
      const c = hostData(transferHosts[i] as object, jsTransferable.kTransfer);
      if (c === undefined) return undefined;
      clones[clones.length] = c;
      datas[datas.length] = written.write(c.data);
    }
    for (let i = 0; i < written.hostObjects.length; i++) {
      const c = hostData(written.hostObjects[i] as object, jsTransferable.kClone);
      if (c === undefined) return undefined;
      clones[clones.length] = c;
      datas[datas.length] = written.write(c.data);
    }
    // Phase 5 (`Message::Deserialize`): all host objects first, then the value, then `kDeserialize`.
    const hosts = nullList<object>();
    for (let i = 0; i < clones.length; i++)
      hosts[hosts.length] = (createObject as (info: string) => object)(
        (clones[i] as CloneData).info,
      );
    const read = deserializer({
      transferred,
      hosts,
      transferHostCount: transferHosts.length,
      cloneBlobHandle: blobHandles.clone,
    });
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
    // `setup`'s deserializer factory: real guest internal modules (zero empty stubs); public Node
    // builtins (`buffer`, `fs`, …) fall through to `loadBuiltin`.
    'internal/blob': modules.blob,
    'internal/file': modules.file,
    'internal/url': modules.url,
    'internal/abort_controller': modules.abortController,
    'internal/event_target': modules.eventTarget,
    'internal/fs/promises': modules.fsPromises,
    'internal/buffer': { markAsUntransferable, isMarkedAsUntransferable },
    'internal/encoding': modules.encoding,
    'internal/validators': modules.validators,
    'internal/worker/io': { markAsUncloneable },
    'internal/util': {
      customInspectSymbol,
      kEmptyObject,
      kEnumerableProperty,
      lazyDOMException: (message: string, name: string) => new DOMException(message, name),
    },
    'internal/worker/clone_dom_exception': { DOMException },
    'internal/worker/js_transferable': jsTransferable,
  } as unknown as Readonly<Record<string, unknown>>;
  const lazyInternal: Readonly<Record<string, () => unknown>> = {
    __proto__: null,
    'internal/streams/readable': modules.streamsReadable,
    'internal/util/types': () => loadBuiltin('util/types'),
    'internal/worker': () => loadBuiltin('worker_threads'),
  } as unknown as Readonly<Record<string, () => unknown>>;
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
      privateSymbols: { transfer_mode_private_symbol: SymbolCtor('transfer_mode_private_symbol') },
      constants: { kDisallowCloneAndTransfer, kTransferable, kCloneable },
    },
  } as unknown as Readonly<Record<string, unknown>>;
  const requireInternal = (id: string): unknown => {
    if (id in internal) return internal[id];
    if (id in lazyInternal) return (lazyInternal[id] as () => unknown)();
    if (isNodeBuiltinSpecifier(id)) return loadBuiltin(id);
    throw new TypeErrorCtor(`Missing internal module '${id}'`);
  };
  const bound = (table: Readonly<Record<string, unknown>>, id: string): unknown => {
    if (!(id in table)) throw new TypeErrorCtor(`Missing internal module '${id}'`);
    return table[id];
  };
  const transferable = createNodeTransferable(
    primordials,
    (id) => bound(bindings, id),
    requireInternal,
  );
  transferable.setup();
  defineProperty(realm, 'structuredClone', {
    __proto__: null,
    value: transferable.structuredClone,
    writable: true,
    enumerable: true,
    configurable: true,
  } as PropertyDescriptor);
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
