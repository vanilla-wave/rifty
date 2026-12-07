import { primordials } from '@riftydev/io';
import {
  type AdvancedIpcPayload,
  decodeAdvancedIpcMessage,
  encodeAdvancedIpcMessage,
  isAdvancedIpcCeiling,
} from '../internal/node-ipc-advanced.ts';
import { inspect } from '../repl/inspect.ts';

/**
 * Node v24 `internal/error_serdes` for a worker thread's fatal error crossing to its parent's
 * `'error'` event: the same branches in the same order, the advanced IPC codec (ADR-0448: Node's
 * v8-serializer table, a snapshot taken once) in place of `v8.serialize` (its refusal falls to
 * the next branch, as Node's throw does; a codec ceiling — a value Node carries — is thrown).
 */
export type WorkerErrorWire =
  | { readonly kind: 'error'; readonly payload: AdvancedIpcPayload }
  | { readonly kind: 'value'; readonly payload: AdvancedIpcPayload }
  | { readonly kind: 'inspected'; readonly text: string }
  | { readonly kind: 'symbol'; readonly text: string }
  | { readonly kind: 'custom-inspected'; readonly text: string }
  | { readonly kind: 'circular' }
  /** Node `COULD_NOT_SERIALIZE_ERROR`: serializing threw (`internal/main/worker_thread`). */
  | { readonly kind: 'unserializable' };

type ErrorRecord = {
  readonly constructor: string;
  readonly properties: Record<PropertyKey, PropertyDescriptor>;
};

const ERRORS: Readonly<Record<string, ErrorConstructor>> = {
  Error,
  TypeError,
  RangeError,
  URIError,
  SyntaxError,
  ReferenceError,
  EvalError,
};
const { ObjectDefineProperty, ObjectGetOwnPropertyDescriptor, ObjectGetPrototypeOf, ReflectApply } =
  primordials;
const objectCreate = Object.create;
const objectAssign = Object.assign;
const ownNames = Object.getOwnPropertyNames;
const objectToString = Object.prototype.toString;
const hasOwn = Object.prototype.hasOwnProperty;
const symbolFor = Symbol.for;
const customInspect = Symbol.for('nodejs.util.inspect.custom');

/** Node's worker `_fatalException`: a throwing serializer still sends the parent an `'error'`. */
export function serializeWorkerFatal(error: unknown): WorkerErrorWire {
  try {
    return serializeWorkerError(error);
  } catch (failure) {
    // A value Node carries but rifty's codec cannot: the parent gets that ceiling, never less.
    if (isAdvancedIpcCeiling(failure)) return serializeWorkerFatal(failure);
    return { kind: 'unserializable' };
  }
}

export function serializeWorkerError(error: unknown, seen: object[] = []): WorkerErrorWire {
  if (typeof error === 'symbol') return { kind: 'symbol', text: inspect(error) };
  try {
    if (
      typeof error === 'object' &&
      error !== null &&
      ReflectApply(objectToString, error, []) === '[object Error]'
    ) {
      for (let i = 0; i < seen.length; i += 1) if (seen[i] === error) return { kind: 'circular' };
      seen[seen.length] = error;
      for (let current: object | null = error; current !== null; ) {
        const ctor: unknown = ObjectGetOwnPropertyDescriptor(current, 'constructor')?.value;
        const name: unknown = ctor
          ? ObjectGetOwnPropertyDescriptor(ctor, 'name')?.value
          : undefined;
        if (typeof name === 'string' && ReflectApply(hasOwn, ERRORS, [name])) {
          const record: ErrorRecord = {
            constructor: name,
            properties: allProperties(error, error, seen),
          };
          return { kind: 'error', payload: encodeAdvancedIpcMessage(record) };
        }
        current = ObjectGetPrototypeOf(current) as object | null;
      }
    }
  } catch (failure) {
    if (isAdvancedIpcCeiling(failure)) throw failure;
    // Node: "Continue regardless of error."
  }
  try {
    if (error != null && customInspect in (error as object)) {
      return { kind: 'custom-inspected', text: inspect(error) };
    }
  } catch {
    // Node: "Continue regardless of error."
  }
  try {
    return { kind: 'value', payload: encodeAdvancedIpcMessage(error) };
  } catch (failure) {
    if (isAdvancedIpcCeiling(failure)) throw failure;
    return { kind: 'inspected', text: inspect(error) };
  }
}

/** Node's `TryGetAllProperties`: the prototype chain's data properties, getters read, `cause` nested. */
function allProperties(
  object: object | null,
  target: object,
  seen: object[],
): Record<PropertyKey, PropertyDescriptor> {
  const all = objectCreate(null) as Record<PropertyKey, PropertyDescriptor>;
  if (object === null) return all;
  const inherited = allProperties(ObjectGetPrototypeOf(object) as object | null, target, seen);
  const inheritedKeys = ownNames(inherited);
  for (let i = 0; i < inheritedKeys.length; i += 1) {
    const key = inheritedKeys[i] as string;
    all[key] = inherited[key] as PropertyDescriptor;
  }
  const keys = ownNames(object);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i] as string;
    let descriptor: PropertyDescriptor | undefined;
    try {
      descriptor = ObjectGetOwnPropertyDescriptor(object, key);
    } catch {
      continue;
    }
    if (descriptor === undefined) continue;
    const getter = descriptor.get;
    if (getter && key !== '__proto__') {
      try {
        // Node deletes get/set: a data descriptor with no `writable`.
        descriptor = {
          value: ReflectApply(getter, target, []),
          enumerable: descriptor.enumerable,
          configurable: descriptor.configurable,
        };
      } catch {
        // Node: "Continue regardless of error."
      }
    }
    if (key === 'cause') {
      descriptor.value = serializeWorkerError(descriptor.value, seen);
      all[key] = descriptor;
    } else if (
      'value' in descriptor &&
      typeof descriptor.value !== 'function' &&
      typeof descriptor.value !== 'symbol'
    ) {
      all[key] = descriptor;
    }
  }
  return all;
}

export function deserializeWorkerError(wire: WorkerErrorWire): unknown {
  switch (wire.kind) {
    case 'error': {
      const { constructor: ctorName, properties: props } = decodeAdvancedIpcMessage(
        wire.payload,
      ) as ErrorRecord;
      ObjectDefineProperty(props, Symbol.toStringTag, {
        value: { value: 'Error', configurable: true },
        enumerable: true,
      });
      const cause = props.cause as PropertyDescriptor | undefined;
      if (cause !== undefined && 'value' in cause) {
        cause.value = deserializeWorkerError(cause.value as WorkerErrorWire);
      }
      const ctor = ReflectApply(hasOwn, ERRORS, [ctorName]) ? ERRORS[ctorName] : Error;
      return objectCreate((ctor as ErrorConstructor).prototype, props);
    }
    case 'value':
      return decodeAdvancedIpcMessage(wire.payload);
    case 'inspected':
      return wire.text;
    case 'symbol':
      return symbolFor(wire.text.slice('Symbol('.length, -1));
    case 'custom-inspected': {
      const text = wire.text;
      return { __proto__: null, [customInspect]: () => text };
    }
    case 'circular':
      return { __proto__: null, [customInspect]: () => '[Circular object]' };
    case 'unserializable':
      return objectAssign(new Error('Serializing an uncaught exception failed'), {
        code: 'ERR_WORKER_UNSERIALIZABLE_ERROR',
      });
  }
}
