/**
 * `worker_threads` transfer lists as Node v24.16.0 reads and refuses them, checked before the
 * native call: Chromium words the same refusals its own way (`Port at index 0 is already
 * neutered.`, `ArrayBuffer at index 1 is a duplicate…`) and accepts lists Node refuses.
 * `postMessage` takes an iterable (an array by its indices) or `{ transfer }`; the constructor
 * reads its `transferList` array-like (`length`, indices), as Node's `SafeArrayIterator` does.
 * Items are checked in order; the first bad one decides, before the value's clone.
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
const isArray = Array.isArray;
/** Web streams: Node transfers them (and `FileHandle`, absent in rifty); rifty does not move them. */
const STREAM_KINDS = (['ReadableStream', 'WritableStream', 'TransformStream'] as const).flatMap(
  (name) => {
    const kind = (globalThis as Record<string, unknown>)[name];
    return typeof kind === 'function' ? [[name, kind as abstract new () => object] as const] : [];
  },
);
const streamKind = (item: unknown): string | undefined =>
  STREAM_KINDS.find(([, kind]) => item instanceof kind)?.[0];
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

/** Node's `ReadIterable`: an array by its indices, else its iterator; `null` = not iterable. */
function readIterable(value: unknown): unknown[] | null {
  if (typeof value !== 'object' && typeof value !== 'function') return null;
  if (value === null) return null;
  if (isArray(value)) {
    const list: unknown[] = [];
    for (let i = 0; i < value.length; i++) list.push(value[i]);
    return list;
  }
  const method = (value as { [SymbolIterator]?: unknown })[SymbolIterator];
  if (typeof method !== 'function') return null;
  const list: unknown[] = [];
  for (const item of { [SymbolIterator]: () => apply(method, value, []) as Iterator<unknown> }) {
    list.push(item);
  }
  return list;
}

/**
 * `Worker#postMessage` / `parentPort.postMessage`'s second argument; `source` is the posting port
 * (Node refuses it in its own list). `surface` names a ceiling's `NotImplementedError`.
 */
export function readPostTransferList(
  argument: unknown,
  surface: string,
  source?: object,
): readonly Transferable[] {
  if (argument === undefined || argument === null) return [];
  if (typeof argument !== 'object' && typeof argument !== 'function') {
    throw notIterable('transferList');
  }
  const list = readIterable(argument);
  if (list !== null) return checked(list, surface, source);
  const transfer = (argument as { transfer?: unknown }).transfer;
  if (transfer === undefined) return [];
  const options = readIterable(transfer);
  if (options === null) throw notIterable('options.transfer');
  return checked(options, surface, source);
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
  const transfer = checked(list, 'worker_threads.Worker');
  if (MessagePortClass !== undefined && transfer.some((item) => item instanceof MessagePortClass)) {
    throw new NotImplementedError(
      'worker_threads.Worker.transferList.MessagePort',
      'a creator blocked in Atomics.wait cannot start its Worker, and receiveMessageOnPort is absent; move the port with worker.postMessage(port, [port])',
    );
  }
  return transfer;
}

/** Node's refusals first, in list order; then a kind Node moves and rifty does not, by name. */
function checked(
  list: readonly unknown[],
  surface: string,
  source?: object,
): readonly Transferable[] {
  const seen = new Set<unknown>();
  let unsupported: string | undefined;
  for (const item of list) {
    if (item instanceof ArrayBufferClass) {
      if (seen.has(item)) throw refusal('Transfer list contains duplicate ArrayBuffer');
      if (isDetachedBuffer(item) || isMarkedAsUntransferable(item)) {
        throw refusal('Cannot transfer object of unsupported type.');
      }
    } else if (source !== undefined && item === source) {
      throw refusal('Transfer list contains source port');
    } else if (MessagePortClass !== undefined && item instanceof MessagePortClass) {
      if (seen.has(item)) throw refusal('Transfer list contains duplicate MessagePort');
      if (isDetachedMessagePort(item)) {
        throw refusal('MessagePort in transfer list is already detached');
      }
    } else {
      const stream = streamKind(item);
      if (stream === undefined) throw refusal('Found invalid value in transferList.');
      if (seen.has(item)) throw refusal(`Transfer list contains duplicate ${stream}`);
      unsupported ??= stream;
    }
    seen.add(item);
  }
  if (unsupported !== undefined) {
    throw new NotImplementedError(
      `${surface}.transferList.${unsupported}`,
      'Node moves a web stream to the other thread; rifty does not carry it',
    );
  }
  return list as readonly Transferable[];
}
