import { primordials } from '@riftydev/io';
import { inspect } from '../repl/inspect.ts';

/**
 * Node v24 `internal/error_serdes` for a worker thread's fatal error crossing to its parent's
 * `'error'` event: the same branches in the same order, structured clone in place of
 * `v8.serialize` (its refusal falls to the next branch, as Node's throw does).
 */
export type WorkerErrorWire =
  | {
      readonly kind: 'error';
      readonly ctor: string;
      readonly props: Record<PropertyKey, PropertyDescriptor>;
    }
  | { readonly kind: 'value'; readonly value: unknown }
  | { readonly kind: 'inspected'; readonly text: string }
  | { readonly kind: 'symbol'; readonly text: string }
  | { readonly kind: 'custom-inspected'; readonly text: string }
  | { readonly kind: 'circular' };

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
const clone = globalThis.structuredClone;
const objectCreate = Object.create;
const ownNames = Object.getOwnPropertyNames;
const objectToString = Object.prototype.toString;
const hasOwn = Object.prototype.hasOwnProperty;
const symbolFor = Symbol.for;
const customInspect = Symbol.for('nodejs.util.inspect.custom');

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
          const wire = {
            kind: 'error',
            ctor: name,
            props: allProperties(error, error, seen),
          } as const;
          clone(wire);
          return wire;
        }
        current = ObjectGetPrototypeOf(current) as object | null;
      }
    }
  } catch {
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
    return { kind: 'value', value: clone(error) };
  } catch {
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
      const props = wire.props;
      ObjectDefineProperty(props, Symbol.toStringTag, {
        value: { value: 'Error', configurable: true },
        enumerable: true,
      });
      const cause = props.cause as PropertyDescriptor | undefined;
      if (cause !== undefined && 'value' in cause) {
        cause.value = deserializeWorkerError(cause.value as WorkerErrorWire);
      }
      const ctor = ReflectApply(hasOwn, ERRORS, [wire.ctor]) ? ERRORS[wire.ctor] : Error;
      return objectCreate((ctor as ErrorConstructor).prototype, props);
    }
    case 'value':
      return wire.value;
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
  }
}
