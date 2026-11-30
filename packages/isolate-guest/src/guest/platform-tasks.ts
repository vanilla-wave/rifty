/**
 * Guest code V8 runs from a platform task: async WebAssembly (`host-async-hold`), `Atomics.waitAsync`
 * and `FinalizationRegistry`. Node's stopped loop runs none of them once `'exit'` began; isolated-vm
 * runs whatever V8 posted beside each task the host hands the isolate, so the calls that decide a
 * natural exit's status (`status`, and `rejection` for the reports V8 recorded) would let them in.
 */
import { isNodeProcessExiting, wrapFunction, wrapMethod } from '@riftydev/runtime-js/internal';

const PromisePrimordial = Promise;
const promiseThen = Promise.prototype.then;
const { apply, construct, defineProperty } = Reflect;
// Null prototype: defining it reads nothing the guest can poison.
const OWN_UNDEFINED = { __proto__: null, value: undefined } as PropertyDescriptor;

export function gatePlatformTasks(process: object): void {
  const gated = (run: (value: unknown) => unknown) => (value: unknown) => {
    if (!isNodeProcessExiting(process)) return run(value);
  };
  wrapMethod(Atomics, 'waitAsync', (native, self, args) => {
    const result = apply(native, self, args) as { async: boolean; value: unknown };
    if (!result.async) return result;
    const pending = result.value as Promise<unknown>;
    // No species lookup: `then` takes `%Promise%`.
    defineProperty(pending, 'constructor', OWN_UNDEFINED);
    result.value = new PromisePrimordial((resolve) => {
      apply(promiseThen, pending, [gated(resolve)]);
    });
    return result;
  });
  const Native = FinalizationRegistry;
  const Wrapped = wrapFunction(Native, {
    construct(target, args: unknown[], newTarget) {
      const cleanup = args.length > 0 ? args[0] : undefined;
      if (typeof cleanup !== 'function') return construct(target, args, newTarget) as object;
      const run = gated((held) => apply(cleanup, undefined, [held]));
      return construct(target, [run], newTarget) as object;
    },
  });
  defineProperty(globalThis, 'FinalizationRegistry', {
    value: Wrapped,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  defineProperty(Native.prototype, 'constructor', {
    value: Wrapped,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}
