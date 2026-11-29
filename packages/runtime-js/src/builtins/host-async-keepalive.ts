/** Host-I/O keepalive: Blob reads, WebAssembly, crypto, WebSocket and BroadcastChannel.
 * Fetch classes/bodies are JS-owned (ADR-0541); only actual host requests hold refs.
 */

import { HOST_BROADCAST_CHANNEL } from '@riftydev/io';
import { ref as keepaliveRef, unref as keepaliveUnref } from '../internal/event-loop-keepalive.ts';
import {
  type AnyFunction,
  type WebAssemblyHoldTarget,
  hold,
  holdMethod,
  installWebAssemblyHold,
  isObject,
  wrapFunction,
  wrapMethod,
} from './host-async-hold.ts';

type Construct = new (...args: unknown[]) => object;

const promiseThen = Promise.prototype.then;
const reflectApply = Reflect.apply;
const reflectConstruct = Reflect.construct;
// Realm primordials for host Blob reads (guest patches cannot reach them).
const streamPrototype = typeof ReadableStream === 'function' ? ReadableStream.prototype : undefined;
const readerPrototype =
  typeof ReadableStreamDefaultReader === 'function'
    ? ReadableStreamDefaultReader.prototype
    : undefined;
const nativeGetReader = streamPrototype?.getReader as AnyFunction | undefined;
const nativeStreamCancel = streamPrototype?.cancel as AnyFunction | undefined;
const nativeRead = readerPrototype?.read as AnyFunction | undefined;
const nativeReaderCancel = readerPrototype?.cancel as AnyFunction | undefined;
const BLOB_READS = ['arrayBuffer', 'bytes', 'text'] as const;
const broadcastChannelName =
  typeof BroadcastChannel === 'function'
    ? Object.getOwnPropertyDescriptor(BroadcastChannel.prototype, 'name')?.get
    : undefined;

interface HostAsyncTarget extends WebAssemblyHoldTarget {
  Blob?: typeof Blob;
  ReadableStream?: typeof ReadableStream;
  SubtleCrypto?: typeof SubtleCrypto;
  WebSocket?: typeof WebSocket;
  BroadcastChannel?: typeof BroadcastChannel;
}

/** Proxy a global constructor; `X.prototype.constructor === X` stays true, as in Node. */
function wrapConstructor(
  target: HostAsyncTarget,
  name: 'WebSocket' | 'BroadcastChannel',
  construct: (original: Construct, args: unknown[], newTarget: Construct) => object,
): object | undefined {
  const ctor = target[name] as unknown as Construct | undefined;
  if (typeof ctor !== 'function') return undefined;
  const proxy = wrapFunction(ctor, {
    construct: (original, args, newTarget) => construct(original, args, newTarget as Construct),
  });
  (target as Record<string, unknown>)[name] = proxy;
  const prototype = ctor.prototype as object;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'constructor');
  Object.defineProperty(prototype, 'constructor', { ...descriptor, value: proxy });
  return prototype;
}

/** Brand checks run no Proxy traps or guest accessors. */
function branded(getter: AnyFunction | undefined, value: unknown): boolean {
  if (getter === undefined || !isObject(value)) return false;
  try {
    reflectApply(getter, value, ['']);
    return true;
  } catch {
    return false;
  }
}
/**
 * The one stream a guest sees over host blob data: every native consumer
 * (readers, async iteration, tee, pipes, bodies) works on it unchanged, and
 * only its pull — a pending host read — holds the loop.
 */
function holdReads(
  ReadableStreamCtor: typeof ReadableStream,
  source: ReadableStream<Uint8Array<ArrayBuffer>>,
): ReadableStream<Uint8Array<ArrayBuffer>> {
  let reader: object | null = null;
  const pull = (controller: ReadableByteStreamController): Promise<void> => {
    reader ??= reflectApply(nativeGetReader as AnyFunction, source, []) as object;
    return reflectApply(
      promiseThen,
      hold(reflectApply(nativeRead as AnyFunction, reader, []), false),
      [
        ({ done, value }: ReadableStreamReadResult<Uint8Array<ArrayBuffer>>) => {
          if (done) {
            controller.close();
            controller.byobRequest?.respond(0);
            return undefined;
          }
          if (value.byteLength === 0) return pull(controller);
          controller.enqueue(value);
          return undefined;
        },
        (error: unknown) => controller.error(error),
      ],
    ) as Promise<void>;
  };
  const stream = new ReadableStreamCtor({
    type: 'bytes',
    pull,
    cancel: (reason) =>
      reader === null
        ? (reflectApply(nativeStreamCancel as AnyFunction, source, [reason]) as Promise<void>)
        : (reflectApply(nativeReaderCancel as AnyFunction, reader, [reason]) as Promise<void>),
  });
  return stream;
}

function installBlobKeepalive(target: HostAsyncTarget): void {
  const blob = target.Blob?.prototype;
  const ReadableStreamCtor = target.ReadableStream;
  if (blob === undefined) return;
  // Node's `arrayBuffer` returns a plain %Promise%; its `text`/`bytes` chain through `then`
  // (the guest's species), as the held copy does.
  for (const read of BLOB_READS) holdMethod(blob, read, () => true, read === 'arrayBuffer');
  if (ReadableStreamCtor === undefined) return;
  wrapMethod(blob, 'stream', (original, self, args) => {
    const native = reflectApply(original, self, args) as ReadableStream<Uint8Array<ArrayBuffer>>;
    return holdReads(ReadableStreamCtor, native);
  });
}

function installWebSocketKeepalive(target: HostAsyncTarget): void {
  // No WebSocket, no hold: a realm may install its EventTarget later (the isolate guest).
  if (typeof target.WebSocket !== 'function') return;
  const addEventListener = EventTarget.prototype.addEventListener;
  const removeEventListener = EventTarget.prototype.removeEventListener;
  wrapConstructor(target, 'WebSocket', (original, args, newTarget) => {
    const socket = reflectConstruct(original, args, newTarget);
    // Native listener API: a subclass override must not run before its constructor.
    const release = (event: Event): void => {
      if (!event.isTrusted) return; // a synthetic `close` does not end the socket
      reflectApply(removeEventListener, socket, ['close', release]);
      keepaliveUnref();
    };
    reflectApply(addEventListener, socket, ['close', release]);
    keepaliveRef();
    return socket;
  });
}

/**
 * A Node `BroadcastChannel` is ref'd from construction until `close()`;
 * Node's `ref()`/`unref()` (absent natively) toggle the hold and return the channel.
 */
function installBroadcastChannelKeepalive(target: HostAsyncTarget): void {
  // rifty's own channels open the native constructor (`openHostBroadcastChannel`).
  if (
    typeof target.BroadcastChannel === 'function' &&
    !Object.hasOwn(target, HOST_BROADCAST_CHANNEL)
  ) {
    Object.defineProperty(target, HOST_BROADCAST_CHANNEL, { value: target.BroadcastChannel });
  }
  /** true = holding, false = unref'd; absent after close. */
  const held = new WeakMap<object, boolean>();
  const prototype = wrapConstructor(target, 'BroadcastChannel', (original, args, newTarget) => {
    const channel = reflectConstruct(original, args, newTarget);
    held.set(channel, true);
    keepaliveRef();
    return channel;
  });
  if (prototype === undefined) return;
  const toggle = (self: unknown, hold: boolean): unknown => {
    if (!isObject(self) || !branded(broadcastChannelName, self)) {
      const error = new TypeError(
        'Value of "this" must be of type BroadcastChannel',
      ) as TypeError & {
        code: string;
      };
      error.code = 'ERR_INVALID_THIS';
      throw error;
    }
    const state = held.get(self);
    if (state !== undefined && state !== hold) {
      held.set(self, hold);
      if (hold) keepaliveRef();
      else keepaliveUnref();
    }
    return self;
  };
  wrapMethod(prototype, 'close', (original, self, args) => {
    const result = reflectApply(original, self, args);
    if (isObject(self) && held.get(self) === true) keepaliveUnref();
    if (isObject(self)) held.delete(self);
    return result;
  });
  // Node's own class methods: non-enumerable, writable, configurable.
  for (const [name, hold] of [
    ['ref', true],
    ['unref', false],
  ] as const) {
    const method = {
      [name](this: unknown) {
        return toggle(this, hold);
      },
    }[name];
    Object.defineProperty(prototype, name, {
      value: method,
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }
}

/** Install once per child realm, beside `installFetchKeepalive`. */
export function installHostAsyncKeepalive(
  target: HostAsyncTarget = globalThis as HostAsyncTarget,
): void {
  installWebAssemblyHold(target);
  installBlobKeepalive(target);
  const always = (): boolean => true;
  const subtle = target.SubtleCrypto?.prototype;
  if (subtle !== undefined) {
    for (const name of Object.getOwnPropertyNames(subtle)) {
      // Node's SubtleCrypto methods are async functions: a plain %Promise%.
      if (name !== 'constructor') holdMethod(subtle, name, always, true);
    }
  }
  installWebSocketKeepalive(target);
  installBroadcastChannelKeepalive(target);
}
