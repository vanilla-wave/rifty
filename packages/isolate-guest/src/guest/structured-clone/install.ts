/**
 * The isolate guest's `structuredClone` and `worker_threads` marks (ADR-0598, lifts ADR-0557 §5's
 * `structuredClone`): Node v24.16.0's `internal/worker/js_transferable` (generated, the wrapper and
 * `setup`) over `nativeStructuredClone`, Node's `Message::Serialize`/`Deserialize` (node_messaging.cc)
 * as JS: the transfer list checked first, the value written (`serialize.ts`), the listed buffers
 * detached, each cloneable host object's `kClone` data written, then the clone read back
 * (`deserialize.ts`) with Node's own classes' `deserializeInfo`/`kDeserialize`.
 */
import {
  markAsUntransferable as markUntransferable,
  isMarkedAsUntransferable as markedUntransferable,
} from '@riftydev/io';
import {
  kCloneable,
  kDisallowCloneAndTransfer,
  kTransferable,
  transferModeOf,
  markAsUncloneable as uncloneable,
} from '@riftydev/io/transfer-mode';
import { notImplemented } from '../loud.ts';
import { blobHandles } from '../node-blob/byte-store.ts';
import { codes } from '../node-errors.ts';
import { jsTransferable } from '../node-internal.ts';
import { DOMException } from '../web-shim.ts';
import { deserializer } from './deserialize.ts';
import createNodeTransferable from './generated/node-transferable.js';
import { abByteLength, abDetached, apply, tries } from './kinds.ts';
import { type Host, serialize } from './serialize.ts';

type Fn = (...args: never[]) => unknown;
const MapCtor = Map;
const mapHas = Map.prototype.has as Fn;
const mapSet = Map.prototype.set as Fn;
const push = Array.prototype.push as Fn;
const ArrayBufferCtor = ArrayBuffer;
// Native, captured before `installTransferGuard` wraps it (marked buffers are refused before here).
const abTransfer = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'transfer')?.value as Fn;
const StringSplit = String.prototype.split as Fn;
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
  const info = `${(result as { deserializeInfo?: unknown }).deserializeInfo as string}`;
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
export function installStructuredClone(modules: NodeModules, env: object): void {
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
    const buffers: object[] = [];
    for (let i = 0; i < transfer.length; i++) {
      const entry = transfer[i];
      if (!isObjectLike(entry)) throw dataCloneError('Found invalid value in transferList.');
      if (markedUntransferable(entry))
        throw dataCloneError('Cannot transfer object of unsupported type.');
      if (tries(abByteLength as Fn, entry, [])) {
        if (apply(abDetached as Fn, entry, []))
          throw dataCloneError('Cannot transfer object of unsupported type.');
        if (apply(mapHas, transferMap, [entry]))
          throw dataCloneError('Transfer list contains duplicate ArrayBuffer');
        apply(mapSet, transferMap, [entry, buffers.length]);
        apply(push, buffers, [entry]);
        continue;
      }
      if (transferModeOf(entry) !== kTransferable)
        throw dataCloneError('Found invalid value in transferList.');
      // Node moves the fd to the clone; no consumer needs it in one isolate (ADR-0598).
      throw notImplemented(
        'isolate-host.structuredClone.transfer(FileHandle)',
        'no FileHandle transfer in the rifty isolate host, ADR-0598',
      );
    }
    const written = serialize(host, value, transferMap);
    const transferred: ArrayBuffer[] = [];
    for (let i = 0; i < buffers.length; i++) {
      const b = buffers[i];
      apply(push, transferred, [
        apply(abDetached as Fn, b, []) ? new ArrayBufferCtor(0) : apply(abTransfer, b, []),
      ]);
    }
    // Node's `Finish`: every cloneable host object's `kClone`, then each one's data written.
    const clones: CloneData[] = [];
    for (let i = 0; i < written.hostObjects.length; i++) {
      const c = cloneData(written.hostObjects[i] as object);
      if (c === undefined) return undefined;
      apply(push, clones, [c]);
    }
    const datas: unknown[] = [];
    for (let i = 0; i < clones.length; i++)
      apply(push, datas, [written.write((clones[i] as CloneData).data)]);
    // Node's `Message::Deserialize`: host objects first, the value, then each `kDeserialize(data)`.
    const hosts: object[] = [];
    for (let i = 0; i < clones.length; i++)
      apply(push, hosts, [
        (createObject as (info: string) => object)((clones[i] as CloneData).info),
      ]);
    const read = deserializer({ transferred, hosts, cloneBlobHandle: blobHandles.clone });
    const result = read(written.root);
    for (let i = 0; i < hosts.length; i++) {
      const target = hosts[i] as Record<symbol, unknown>;
      apply(target[jsTransferable.kDeserialize] as Fn, target, [read(datas[i])]);
    }
    return result;
  }

  const internal: Readonly<Record<string, unknown>> = {
    __proto__: null,
    'internal/errors': { codes },
    'internal/webidl': modules.webidl,
    // `setup`'s deserializer factory: the `deserializeInfo` modules of the guest's cloneable classes.
    'internal/blob': modules.blob,
    'internal/file': modules.file,
    'internal/worker/clone_dom_exception': { DOMException },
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
    if (!(id in table)) throw new Error(`structured-clone: unbound ${id}`);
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
  uncloneable(obj);
}
/** `worker_threads.markAsUntransferable` (Node's `internal/buffer.js`; an ArrayBuffer's detach key: io's guard). */
export function markAsUntransferable(obj: unknown): void {
  markUntransferable(obj);
}
/** `worker_threads.isMarkedAsUntransferable` (Node's `internal/buffer.js`). */
export function isMarkedAsUntransferable(obj: unknown): boolean {
  return markedUntransferable(obj);
}
