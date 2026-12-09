import { runtimeProxy } from './proxy-identity.ts';
/**
 * ADR-0447: Node's manual `MessagePort` reference API (`ref`/`unref`/`hasRef`)
 * in Node child realms. A referenced port holds one ADR-0152 keepalive ref until
 * it is unref'd or either end of its pair closes. Pairs are recorded by the
 * guest-visible `MessageChannel` Proxy. Chromium has no close/detach signal, so a
 * release beyond a transfer is unobservable: moving a referenced pair, or
 * referencing a port of a split pair, is a named throw, never a hang.
 */

import { NotImplementedError } from '@riftydev/io';
import { markUncountedSource } from './esm-evaluations.ts';
import { ref as keepaliveRef, unref as keepaliveUnref } from './event-loop-keepalive.ts';

interface PortRecord {
  referenced: boolean;
  closed: boolean;
  /** This end was transferred away; its copy lives elsewhere. */
  moved: boolean;
  peer: PortRecord;
}

interface MessagePortRefState {
  readonly channel: typeof MessageChannel;
  /** The realm's `structuredClone` with this module's transfer bookkeeping, as installed. */
  readonly structuredClone: typeof structuredClone;
  /** A port closed by its own `close()`, or a recorded port moved away. */
  readonly detached: (port: object) => boolean;
}

type NativeMethod = (this: unknown, ...args: unknown[]) => unknown;
export type Forward = (list: readonly unknown[]) => unknown;

const STATE = Symbol.for('rifty.runtime-js.message-port-ref.v1');
// Primordials captured at load: the wrappers run after guest code may have patched
// `Reflect`, `Object`, `Array.prototype` or the array iterator; guest-observable
// reads are only the ones the native WebIDL conversion would make, once.
const apply = Reflect.apply;
const objectCreate = Object.create;
const defineProperty = Object.defineProperty;
const SymbolIterator: typeof Symbol.iterator = Symbol.iterator;
const NativeArrayBuffer = ArrayBuffer;

/** `list[index] = value` without consulting `Array.prototype` setters. */
export function setOwn(list: unknown[], index: number, value: unknown): void {
  defineProperty(list, index, {
    __proto__: null,
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  } as PropertyDescriptor);
}

/** Copy of `args` into a fresh array literal: no `slice`, no species, no iterator. */
export function copyList(args: readonly unknown[]): unknown[] {
  const copy: unknown[] = [];
  for (let i = 0; i < args.length; i++) setOwn(copy, i, args[i]);
  return copy;
}

/**
 * A null-prototype iterable over `list` for the native sequence conversion: the
 * native call iterates it with these methods, never with the realm's (guest-
 * patchable) `Array.prototype[@@iterator]` / `%ArrayIteratorPrototype%.next`.
 */
function sequenceOf(list: readonly unknown[]): object {
  let index = 0;
  const next = (): IteratorResult<unknown> =>
    index < list.length
      ? ({ __proto__: null, value: list[index++], done: false } as IteratorResult<unknown>)
      : ({ __proto__: null, value: undefined, done: true } as IteratorResult<unknown>);
  const iterator = { __proto__: null, next };
  return { __proto__: null, [SymbolIterator]: () => iterator };
}
const TRANSFERRED_HINT =
  'rifty cannot observe the release of a MessagePort whose pair was split by a transfer (ADR-0447)';

function isObject(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

function nativeGetter(target: object, key: PropertyKey): NativeMethod {
  const get = Object.getOwnPropertyDescriptor(target, key)?.get;
  if (get === undefined) throw new Error(`message-port-ref: no native ${String(key)} getter`);
  return get as NativeMethod;
}

export function ownerOf(object: object, key: PropertyKey): object | null {
  for (let owner: object | null = object; owner !== null; owner = Object.getPrototypeOf(owner)) {
    if (Object.prototype.hasOwnProperty.call(owner, key)) return owner;
  }
  return null;
}

/**
 * Replace a method in place, keeping its descriptor attributes, `name` and
 * `length`. The wrapper is a method (no `prototype`, not constructible).
 */
export function wrapMethod(
  owner: object,
  key: string,
  wrap: (native: NativeMethod, receiver: unknown, args: unknown[]) => unknown,
): void {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key);
  const native = descriptor?.value as NativeMethod | undefined;
  if (typeof native !== 'function') return;
  const wrapper = {
    [key](this: unknown, ...args: unknown[]): unknown {
      return wrap(native, this, args);
    },
  }[key] as NativeMethod;
  Object.defineProperty(wrapper, 'length', { value: native.length });
  Object.defineProperty(owner, key, { ...descriptor, value: wrapper });
}

/**
 * WebIDL sequence conversion, read once: stops at the first non-object, where the
 * native conversion throws its own TypeError when handed the list.
 */
function readSequence(iterable: object, method: NativeMethod): unknown[] {
  const iterator = apply(method, iterable, []);
  if (!isObject(iterator))
    throw new TypeError('Result of the Symbol.iterator method is not an object');
  const next = (iterator as { next?: unknown }).next as NativeMethod;
  const list: unknown[] = [];
  for (;;) {
    const step = apply(next, iterator, []);
    if (!isObject(step)) throw new TypeError(`Iterator result ${String(step)} is not an object`);
    if ((step as IteratorResult<unknown>).done) return list;
    const value = (step as IteratorResult<unknown>).value;
    setOwn(list, list.length, value);
    if (!isObject(value)) return list;
  }
}

/**
 * Read a transfer argument exactly once and build the argument the native call
 * gets instead. `null` = nothing to read (native handles `undefined`/`null`/
 * primitives itself). Non-iterable shapes are forwarded so native throws its own
 * TypeError. Options keep the caller's object as prototype, so any other member
 * the native reads (`includeUserActivation`) is read from it, once. A read list
 * is forwarded as a primordial-only iterable (`sequenceOf`).
 */
export function readTransfer(
  argument: unknown,
  sequenceOverload: boolean,
): { readonly list: readonly unknown[]; readonly forward: Forward } | null {
  if (!isObject(argument)) return null;
  if (sequenceOverload) {
    const method = (argument as { [Symbol.iterator]?: unknown })[SymbolIterator];
    if (method !== undefined && method !== null) {
      if (typeof method !== 'function') {
        return { list: [], forward: () => ({ __proto__: null, [SymbolIterator]: method }) };
      }
      return { list: readSequence(argument, method as NativeMethod), forward: sequenceOf };
    }
  }
  const options = (transfer: unknown): object =>
    objectCreate(argument, {
      __proto__: null,
      [SymbolIterator]: { __proto__: null, value: undefined },
      transfer: { __proto__: null, value: transfer },
    } as unknown as PropertyDescriptorMap);
  const transfer = (argument as { transfer?: unknown }).transfer;
  if (!isObject(transfer)) return { list: [], forward: () => options(transfer) };
  const method = (transfer as { [Symbol.iterator]?: unknown })[SymbolIterator];
  if (typeof method !== 'function') {
    return { list: [], forward: () => options({ __proto__: null, [SymbolIterator]: method }) };
  }
  return {
    list: readSequence(transfer, method as NativeMethod),
    forward: (list) => options(sequenceOf(list)),
  };
}

/** `require('node:worker_threads').MessageChannel`: the recorded constructor once installed. */
export function nodeMessageChannel(): typeof MessageChannel | undefined {
  const state = (globalThis as { [STATE]?: MessagePortRefState })[STATE];
  return state?.channel ?? globalThis.MessageChannel;
}

const nativeStructuredClone = globalThis.structuredClone;

/** `structuredClone(value, { transfer })` that keeps the moved ports' records (a moved pair releases). */
export function cloneTransferring(value: unknown, transfer: readonly unknown[]): unknown {
  const state = (globalThis as { [STATE]?: MessagePortRefState })[STATE];
  return (state?.structuredClone ?? nativeStructuredClone)(value, {
    transfer: copyList(transfer) as Transferable[],
  });
}

/** Node's "already detached" port: its own `close()` ran, or (recorded ports) an earlier transfer moved it. */
export function isDetachedMessagePort(port: object): boolean {
  return (globalThis as { [STATE]?: MessagePortRefState })[STATE]?.detached(port) === true;
}

/**
 * A realm without ADR-0447 (the no-COI toolchain realm): each guest-visible
 * `MessageChannel` made marks an uncounted source (ADR-0594); identity stays native.
 */
export function installMessageChannelMark(): void {
  const realm = globalThis as typeof globalThis & { [STATE]?: MessagePortRefState };
  const Channel = realm.MessageChannel;
  if (typeof Channel !== 'function' || realm[STATE] !== undefined) return;
  const channel = runtimeProxy(Channel, {
    construct(target, args, newTarget) {
      const created = Reflect.construct(target, args, newTarget) as MessageChannel;
      markUncountedSource();
      return created;
    },
  });
  const prototypeConstructor = Object.getOwnPropertyDescriptor(Channel.prototype, 'constructor');
  Object.defineProperty(Channel.prototype, 'constructor', {
    ...prototypeConstructor,
    value: channel,
  });
  const globalChannel = Object.getOwnPropertyDescriptor(realm, 'MessageChannel');
  Object.defineProperty(realm, 'MessageChannel', { ...globalChannel, value: channel });
}

/**
 * Install ADR-0447 in this realm (Node child realms, pre-entry). Skipped where
 * ports already have `ref` (the Node host, or a second bundle in the realm).
 */
export function installMessagePortReference(): void {
  const realm = globalThis as typeof globalThis & { [STATE]?: MessagePortRefState };
  const Port = realm.MessagePort;
  const Channel = realm.MessageChannel;
  if (typeof Port !== 'function' || typeof Channel !== 'function') return;
  if ('ref' in Port.prototype || realm[STATE] !== undefined) return;

  const records = new WeakMap<object, PortRecord>();
  const portBrand = nativeGetter(Port.prototype, 'onmessage');
  const port1 = nativeGetter(Channel.prototype, 'port1');
  const port2 = nativeGetter(Channel.prototype, 'port2');
  // Detach test of the transfer probe only — this module's own native fixed-length
  // 1-byte buffer, never a guest's: its `byteLength` is 0 exactly when detached.
  // Not `ArrayBuffer.prototype.detached`: Chrome 114, the ADR-0469 floor is 108.
  const byteLength = nativeGetter(NativeArrayBuffer.prototype, 'byteLength');

  const recordOf = (port: unknown): PortRecord | undefined => {
    Reflect.apply(portBrand, port, []); // TypeError: Illegal invocation, as in Node
    return records.get(port as object);
  };
  const release = (record: PortRecord): void => {
    record.closed = true;
    if (!record.referenced) return;
    record.referenced = false;
    keepaliveUnref();
  };

  const channel = runtimeProxy(Channel, {
    construct(target, args, newTarget) {
      const created = Reflect.construct(target, args, newTarget) as MessageChannel;
      markUncountedSource();
      const first = { referenced: false, closed: false, moved: false } as PortRecord;
      const second: PortRecord = { referenced: false, closed: false, moved: false, peer: first };
      first.peer = second;
      records.set(Reflect.apply(port1, created, []) as object, first);
      records.set(Reflect.apply(port2, created, []) as object, second);
      return created;
    },
  });

  const methods = {
    ref(this: unknown): void {
      const record = recordOf(this);
      if (record?.closed === true) return;
      if (record === undefined || record.peer.moved) {
        throw new NotImplementedError('MessagePort.ref.transferred', TRANSFERRED_HINT);
      }
      if (record.referenced) return;
      record.referenced = true;
      keepaliveRef();
    },
    unref(this: unknown): void {
      const record = recordOf(this);
      if (record?.referenced !== true) return;
      record.referenced = false;
      keepaliveUnref();
    },
    hasRef(this: unknown): boolean {
      return recordOf(this)?.referenced === true;
    },
  };
  for (const [key, value] of Object.entries(methods)) {
    Object.defineProperty(Port.prototype, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }

  // Node detaches only the end closed (or moved), never its peer.
  const closedEnds = new WeakSet<object>();
  // Node: closing either end closes the pair. A moved end's close is a native no-op.
  wrapMethod(Port.prototype, 'close', (native, receiver, args) => {
    const result = Reflect.apply(native, receiver, args);
    if (isObject(receiver)) closedEnds.add(receiver);
    const record = records.get(receiver as object);
    if (record !== undefined && !record.moved) {
      release(record);
      release(record.peer);
    }
    return result;
  });

  /**
   * One transfer check for every entry point that moves a port. A referenced
   * pair is refused before anything detaches; recorded ports that really moved
   * (a probe buffer rides along: Chromium drops a closed port's transfer) are
   * released as closed. The native return value is kept.
   */
  const transferring =
    (receiverOk: (receiver: unknown) => boolean, sequenceOverload: boolean) =>
    (native: NativeMethod, receiver: unknown, args: unknown[]): unknown => {
      if (args.length < 2 || !receiverOk(receiver)) return apply(native, receiver, args);
      const read = readTransfer(args[1], sequenceOverload);
      if (read === null) return apply(native, receiver, args);
      const moving: PortRecord[] = [];
      for (let i = 0; i < read.list.length; i++) {
        const record = records.get(read.list[i] as object);
        if (record === undefined) continue;
        if (record.referenced || record.peer.referenced) {
          throw new NotImplementedError(
            'MessagePort.transfer.referenced',
            'a referenced MessagePort pair cannot be transferred in rifty (ADR-0447)',
          );
        }
        setOwn(moving, moving.length, record);
      }
      const forwarded = copyList(args);
      if (moving.length === 0) {
        setOwn(forwarded, 1, read.forward(read.list));
        return apply(native, receiver, forwarded);
      }
      const probe = new NativeArrayBuffer(1);
      const withProbe = copyList(read.list);
      setOwn(withProbe, withProbe.length, probe);
      setOwn(forwarded, 1, read.forward(withProbe));
      const result = apply(native, receiver, forwarded);
      if (apply(byteLength, probe, []) === 0) {
        for (let i = 0; i < moving.length; i++) {
          const record = moving[i] as PortRecord;
          record.moved = true;
          release(record);
        }
      }
      return result;
    };
  const branded =
    (brand: NativeMethod) =>
    (receiver: unknown): boolean => {
      try {
        Reflect.apply(brand, receiver, []);
        return true;
      } catch {
        return false;
      }
    };

  wrapMethod(Port.prototype, 'postMessage', transferring(branded(portBrand), true));
  const WorkerCtor = realm.Worker;
  if (typeof WorkerCtor === 'function') {
    const workerBrand = nativeGetter(WorkerCtor.prototype, 'onmessage');
    wrapMethod(WorkerCtor.prototype, 'postMessage', transferring(branded(workerBrand), true));
  }
  // Realm operations (`postMessage` on the worker global, `structuredClone`).
  const isRealm = (receiver: unknown): boolean =>
    receiver === undefined || receiver === null || receiver === realm;
  for (const [key, sequenceOverload] of [
    ['postMessage', true],
    ['structuredClone', false],
  ] as const) {
    const owner = ownerOf(realm, key);
    const operation = transferring(isRealm, sequenceOverload);
    if (owner !== null) {
      wrapMethod(owner, key, (native, receiver, args) =>
        operation(native, receiver ?? realm, args),
      );
    }
  }

  const prototypeConstructor = Object.getOwnPropertyDescriptor(Channel.prototype, 'constructor');
  Object.defineProperty(Channel.prototype, 'constructor', {
    ...prototypeConstructor,
    value: channel,
  });
  const globalChannel = Object.getOwnPropertyDescriptor(realm, 'MessageChannel');
  Object.defineProperty(realm, 'MessageChannel', { ...globalChannel, value: channel });
  const detached = (port: object): boolean =>
    closedEnds.has(port) || records.get(port)?.moved === true;
  Object.defineProperty(realm, STATE, {
    value: {
      channel,
      structuredClone: realm.structuredClone,
      detached,
    } satisfies MessagePortRefState,
  });
}
