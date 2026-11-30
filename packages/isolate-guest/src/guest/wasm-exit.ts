/**
 * Async WebAssembly at the process end (ADR-0557, PR #486). V8 compiles bytes on its own threads
 * and settles from a platform task, which isolated-vm runs between the host's calls: after
 * `'exit'` began that is a completion Node's stopped loop never delivers, and it would race the
 * status. One begun then, or still pending then, never settles; every other source (a `Module`,
 * empty bytes, a non-buffer) settles inside the call, as promise jobs, and is left alone.
 */
import { isNodeProcessExiting, runtimeProxy } from '@riftydev/runtime-js/internal';

type AnyFunction = (...args: unknown[]) => unknown;

const PromisePrimordial = Promise;
const promiseThen = Promise.prototype.then;
const reflectApply = Reflect.apply;
const defineProperty = Object.defineProperty;
// Null prototype: defining it reads nothing the guest can poison.
const OWN_UNDEFINED = { __proto__: null, value: undefined } as PropertyDescriptor;
const getterOf = (owner: object): AnyFunction =>
  Object.getOwnPropertyDescriptor(owner, 'byteLength')?.get as AnyFunction;
// Internal-slot reads: each throws off its own kind, with no guest lookup.
const BYTE_LENGTHS = [
  getterOf(Object.getPrototypeOf(Uint8Array.prototype) as object),
  getterOf(ArrayBuffer.prototype),
] as const;

function byteLength(getter: AnyFunction, source: unknown): number {
  try {
    return reflectApply(getter, source, []) as number;
  } catch {
    return 0;
  }
}

const compilesOnHost = (source: unknown): boolean =>
  byteLength(BYTE_LENGTHS[0], source) > 0 || byteLength(BYTE_LENGTHS[1], source) > 0;

export function installWasmExit(process: object): void {
  for (const name of ['compile', 'instantiate'] as const) {
    const native = WebAssembly[name] as unknown as AnyFunction;
    const value = runtimeProxy(native, {
      apply(target, self, args: unknown[]): unknown {
        // Before the call: in it guest code can run and detach the bytes V8 already copied.
        const imports = name === 'instantiate' && args.length > 1 ? args[1] : undefined;
        const onHost =
          args.length > 0 &&
          compilesOnHost(args[0]) &&
          // V8 rejects a non-object `imports` inside the call.
          (imports === undefined ||
            typeof imports === 'function' ||
            (typeof imports === 'object' && imports !== null));
        if (onHost && isNodeProcessExiting(process)) return new PromisePrimordial(() => {});
        const pending = reflectApply(target, self, args) as Promise<unknown>;
        if (!onHost) return pending;
        defineProperty(pending, 'constructor', OWN_UNDEFINED);
        return new PromisePrimordial((resolve, reject) => {
          reflectApply(promiseThen, pending, [
            (result: unknown) => {
              if (!isNodeProcessExiting(process)) resolve(result);
            },
            (error: unknown) => {
              if (!isNodeProcessExiting(process)) reject(error);
            },
          ]);
        });
      },
    });
    defineProperty(WebAssembly, name, {
      value,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  }
}
