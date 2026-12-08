/**
 * `worker_threads` transfer lists as Node v24.16.0 reads and refuses them, checked before the
 * native call: Chromium words the same refusals its own way (`Port at index 0 is already
 * neutered.`, `ArrayBuffer at index 1 is a duplicate…`) and accepts lists Node refuses.
 * `postMessage` takes an iterable or `{ transfer }`; the constructor reads its `transferList`
 * array-like (`length`, indices), as Node's `SafeArrayIterator` does. Items are checked in order;
 * the first bad one decides, before the value's clone.
 */

import { NotImplementedError } from '@riftydev/io';
import { isMarkedAsUntransferable } from '../internal/clone-marks.ts';
import { isDetachedMessagePort } from '../internal/message-port-ref.ts';
import { withCode } from '../internal/primordial-error.ts';

const DOMExceptionClass = globalThis.DOMException;
const ArrayBufferClass = globalThis.ArrayBuffer;
const MessagePortClass = globalThis.MessagePort;
const TypeErrorClass = TypeError;
const SymbolIterator: typeof Symbol.iterator = Symbol.iterator;
const nativeStructuredClone = globalThis.structuredClone;
const apply = Reflect.apply;
const byteLength = Object.getOwnPropertyDescriptor(ArrayBufferClass.prototype, 'byteLength')
  ?.get as (this: ArrayBuffer) => number;

const refusal = (message: string): DOMException => new DOMExceptionClass(message, 'DataCloneError');
const notIterable = (what: string): TypeError =>
  withCode(
    new TypeErrorClass(`Optional ${what} argument must be an iterable`),
    'ERR_INVALID_ARG_TYPE',
  );

/** Detached: `byteLength` 0 and the clone refuses it (`ArrayBuffer.prototype.detached` is Chrome 114+). */
function isDetachedBuffer(buffer: ArrayBuffer): boolean {
  if (apply(byteLength, buffer, []) !== 0) return false;
  try {
    nativeStructuredClone(buffer);
    return false;
  } catch {
    return true;
  }
}

function iterate(iterable: object, method: unknown, what: string): unknown[] {
  if (typeof method !== 'function') throw notIterable(what);
  const list: unknown[] = [];
  for (const item of { [SymbolIterator]: () => apply(method, iterable, []) as Iterator<unknown> }) {
    list.push(item);
  }
  return list;
}

/** `Worker#postMessage` / `parentPort.postMessage`'s second argument. */
export function readPostTransferList(argument: unknown): readonly Transferable[] {
  if (argument === undefined || argument === null) return [];
  if (typeof argument !== 'object' && typeof argument !== 'function') {
    throw notIterable('transferList');
  }
  const method = (argument as { [SymbolIterator]?: unknown })[SymbolIterator];
  if (method !== undefined && method !== null) {
    return checked(iterate(argument, method, 'transferList'));
  }
  const transfer = (argument as { transfer?: unknown }).transfer;
  if (transfer === undefined || transfer === null) return [];
  if (typeof transfer !== 'object' && typeof transfer !== 'function') {
    throw notIterable('options.transfer');
  }
  return checked(
    iterate(
      transfer,
      (transfer as { [SymbolIterator]?: unknown })[SymbolIterator],
      'options.transfer',
    ),
  );
}

/**
 * The `Worker` constructor's `transferList` option: array-like, iterators never read.
 * A port in a valid list is a declared ceiling: moved at construction it is the sync-bridge
 * shape (esbuild `*Sync`, synckit) whose creator then `Atomics.wait`s on a Worker that cannot
 * start (`worker-threads-prompt-start-atomics-wait`) and reads `receiveMessageOnPort`
 * (`worker-threads-receive-message-on-port`); moving it would turn their loud refusal into a hang.
 * Lifted when both close. `worker.postMessage(port, [port])` after construction moves it.
 */
export function readConstructorTransferList(option: unknown): readonly Transferable[] {
  if (!option) return [];
  const source = Object(option) as { length?: unknown; [index: number]: unknown };
  const length = Math.min(Math.max(Math.trunc(Number(source.length)) || 0, 0), 2 ** 32 - 1);
  const list: unknown[] = [];
  for (let i = 0; i < length; i++) list.push(source[i]);
  const transfer = checked(list);
  if (MessagePortClass !== undefined && transfer.some((item) => item instanceof MessagePortClass)) {
    throw new NotImplementedError(
      'worker_threads.Worker.transferList.MessagePort',
      'a creator blocked in Atomics.wait cannot start its Worker, and receiveMessageOnPort is absent; move the port with worker.postMessage(port, [port])',
    );
  }
  return transfer;
}

function checked(list: readonly unknown[]): readonly Transferable[] {
  const seen = new Set<unknown>();
  for (const item of list) {
    if (item instanceof ArrayBufferClass) {
      if (seen.has(item)) throw refusal('Transfer list contains duplicate ArrayBuffer');
      if (isDetachedBuffer(item) || isMarkedAsUntransferable(item)) {
        throw refusal('Cannot transfer object of unsupported type.');
      }
    } else if (MessagePortClass !== undefined && item instanceof MessagePortClass) {
      if (seen.has(item)) throw refusal('Transfer list contains duplicate MessagePort');
      if (isDetachedMessagePort(item)) {
        throw refusal('MessagePort in transfer list is already detached');
      }
    } else {
      throw refusal('Found invalid value in transferList.');
    }
    seen.add(item);
  }
  return list as readonly Transferable[];
}
