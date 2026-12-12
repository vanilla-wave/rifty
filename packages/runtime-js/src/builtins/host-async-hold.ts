/** The host-async hold (ADR-0529): one ref per pending host promise, wrapped native methods with
 * Node's shape, and its one surface every host has: async WebAssembly. A realm with more holds
 * (`installHostAsyncKeepalive`) builds on it; the isolate guest loads this alone, so its heap
 * carries no Blob/WebSocket/BroadcastChannel code.
 */
import { primordials } from '@riftydev/io';
import { ref as keepaliveRef, unref as keepaliveUnref } from '../internal/event-loop-keepalive.ts';
import { runtimeProxy } from '../internal/proxy-identity.ts';

export type AnyFunction = (...args: unknown[]) => unknown;

const enqueueMicrotask = queueMicrotask;
const promiseThen = Promise.prototype.then;
const reflectApply = Reflect.apply;
const defineProperty = Object.defineProperty;
const weakMapGet = WeakMap.prototype.get;
// Null prototype: defining it reads nothing the guest can poison.
const OWN_UNDEFINED = { __proto__: null, value: undefined } as PropertyDescriptor;

/** The targets of the WebAssembly hold. */
export interface WebAssemblyHoldTarget {
  Function?: typeof Function;
  WebAssembly?: Pick<typeof WebAssembly, 'compile' | 'instantiate'>;
}

/** Wrapper → wrapped native function, for `Function#toString`. */
const originals = new WeakMap<object, object>();
export const isObject = (value: unknown): value is object =>
  (typeof value === 'object' || typeof value === 'function') && value !== null;

/**
 * One ref until the native promise settles; returns the tracked copy (rejection stays unhandled
 * if unobserved). `plain`: the Node counterpart returns a plain `%Promise%`, so the
 * copy must not consult the guest's species: an own `constructor: undefined` on the native
 * promise (never handed out) makes `then`'s SpeciesConstructor take `%Promise%` without a lookup.
 * Captured primordials only, no syntax through a prototype (`async-wasm.test.ts` poison rows).
 */
export function hold<T>(value: T, plain: boolean): T {
  let tracked: T;
  try {
    if (plain) defineProperty(value, 'constructor', OWN_UNDEFINED);
    tracked = reflectApply(promiseThen, value, [
      (result: unknown) => {
        keepaliveUnref();
        return result;
      },
      (error: unknown) => {
        keepaliveUnref();
        throw error;
      },
    ]) as T;
  } catch {
    // Not a promise (nothing pending), or — not `plain` — the guest's species threw; Node's
    // `text`/`bytes` would throw it synchronously (`backlog/runtime-js/post-guest-paths-use-replaceable-intrinsics`).
    return value;
  }
  keepaliveRef();
  return tracked;
}

/**
 * A call begun once the process is ending: what V8 settled inside it (a throwing option getter),
 * as Node; a completion its platform task delivers, never — Node's loop has stopped.
 */
function settledInCall(result: Promise<unknown>): Promise<unknown> {
  defineProperty(result, 'constructor', OWN_UNDEFINED);
  return new primordials.Promise((resolve, reject) => {
    let late = false;
    reflectApply(promiseThen, result, [
      (value: unknown) => {
        if (!late) resolve(value);
      },
      (error: unknown) => {
        if (!late) reject(error);
      },
    ]);
    // After the reaction of a promise already settled, before any later task.
    enqueueMicrotask(() => {
      late = true;
    });
  });
}

/** `wrapper`'s `Function#toString` is `original`'s (`installToStringMask`): a wrapper made elsewhere. */
export function maskSource(wrapper: object, original: object): void {
  originals.set(wrapper, original);
}
/** The original behind a `maskSource`/`wrapFunction` wrapper (or `wrapper` itself). */
export function unmaskSource(wrapper: unknown): unknown {
  return (isObject(wrapper) && reflectApply(weakMapGet, originals, [wrapper])) || wrapper;
}

export function wrapFunction<F extends object>(original: F, handler: ProxyHandler<F>): F {
  const proxy = runtimeProxy(original, handler);
  originals.set(proxy, original);
  return proxy;
}

export function wrapMethod(
  owner: object,
  name: PropertyKey,
  apply: (original: AnyFunction, self: unknown, args: unknown[]) => unknown,
): void {
  const descriptor = Object.getOwnPropertyDescriptor(owner, name);
  if (typeof descriptor?.value !== 'function') return;
  Object.defineProperty(owner, name, {
    ...descriptor,
    value: wrapFunction(descriptor.value as AnyFunction, { apply }),
  });
}

export function holdMethod(
  owner: object,
  name: PropertyKey,
  counts: (self: unknown, args: unknown[]) => boolean,
  plain = false,
  ended = (): boolean => false,
): void {
  wrapMethod(owner, name, (original, self, args) => {
    // Before the call: inside it guest code can run (a compile's `options.builtins` getter)
    // and detach or shrink the bytes V8 already copied into its job.
    const held = counts(self, args);
    const result = reflectApply(original, self, args);
    if (held && ended()) return settledInCall(result as Promise<unknown>);
    return held ? hold(result, plain) : result;
  });
}

// Internal-slot reads: no guest lookup. %TypedArray%'s getter throws off a TypedArray, ArrayBuffer's
// off a shared or non-buffer.
const typedArrayByteLength = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype) as object,
  'byteLength',
)?.get as AnyFunction;
const arrayBufferByteLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')
  ?.get as AnyFunction;
/**
 * V8 starts a compile job only for non-empty TypedArray or ArrayBuffer bytes; every other
 * source (a `Module`, a DataView, a SharedArrayBuffer, empty or detached bytes, a non-buffer)
 * settles inside the call, so holding it would only move its settle a microtask past Node's.
 */
function compilesOnHost(source: unknown): boolean {
  try {
    return (reflectApply(typedArrayByteLength, source, []) as number) > 0;
  } catch {}
  try {
    return (reflectApply(arrayBufferByteLength, source, []) as number) > 0;
  } catch {}
  return false;
}
/** Argument `i` as V8 sees it: a missing one is `undefined`, never an `Array.prototype` index. */
const arg = (args: unknown[], i: number): unknown => (i < args.length ? args[i] : undefined);
/** `instantiate(bytes, imports)`: V8 rejects a non-object `imports` inside the call. */
const instantiatesOnHost = (_self: unknown, args: unknown[]): boolean => {
  const imports = arg(args, 1);
  return (imports === undefined || isObject(imports)) && compilesOnHost(arg(args, 0));
};

export function installToStringMask(target: WebAssemblyHoldTarget): void {
  const prototype = target.Function?.prototype;
  if (prototype === undefined) return;
  wrapMethod(prototype, 'toString', (original, self, args) =>
    reflectApply(original, (isObject(self) && originals.get(self)) || self, args),
  );
}

/**
 * Hold async WebAssembly on `target.WebAssembly`, and mask the wrappers' `Function#toString`.
 * `ended`: calls begun then never settle. Only for a realm whose every call is the guest's: a
 * shared one (no-COI) also runs rifty's own after a command's `exit()`.
 */
export function installWebAssemblyHold(
  target: WebAssemblyHoldTarget,
  ended = (): boolean => false,
): void {
  installToStringMask(target);
  const wasm = target.WebAssembly;
  if (wasm === undefined) return;
  holdMethod(wasm, 'compile', (_self, args) => compilesOnHost(arg(args, 0)), true, ended);
  holdMethod(wasm, 'instantiate', instantiatesOnHost, true, ended);
}
