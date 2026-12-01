/**
 * Guest code V8 runs from a platform task: async WebAssembly (`host-async-hold`), `Atomics.waitAsync`
 * and `FinalizationRegistry`. Node's stopped loop runs none of them once `'exit'` began; isolated-vm
 * runs whatever V8 posted beside each task the host hands the isolate, so the calls that decide a
 * natural exit's status (`status`, and `rejection` for the reports V8 recorded) would let them in.
 */
import { primordials } from '@riftydev/io';
import { isNodeProcessExiting, wrapFunction, wrapMethod } from '@riftydev/runtime-js/internal';

export function gatePlatformTasks(process: object): void {
  const gated = (run: (value: unknown) => unknown) => (value: unknown) => {
    if (!isNodeProcessExiting(process)) return run(value);
  };
  // Always here (Node 24); `check:es-floor` wants a post-ES2022 builtin behind its guard.
  if (typeof (Atomics as { waitAsync?: unknown }).waitAsync === 'function') {
    wrapMethod(Atomics, 'waitAsync', (native, self, args) => {
      const result = primordials.ReflectApply(native, self, args) as {
        async: boolean;
        value: unknown;
      };
      if (!result.async) return result;
      const pending = result.value as Promise<unknown>;
      // No species lookup: `then` takes `%Promise%`; the descriptor's null prototype reads nothing a guest put.
      primordials.ObjectDefineProperty(pending, 'constructor', {
        __proto__: null,
        value: undefined,
      } as PropertyDescriptor);
      result.value = new primordials.Promise((resolve) => {
        primordials.PromisePrototypeThen(pending, gated(resolve));
      });
      return result;
    });
  }
  const Native = FinalizationRegistry;
  const Wrapped = wrapFunction(Native, {
    construct(target, args: unknown[], newTarget) {
      const cleanup = args.length > 0 ? (args[0] as (held: unknown) => void) : undefined;
      if (typeof cleanup !== 'function')
        return primordials.ReflectConstruct(target, args, newTarget);
      const run = gated((held) => primordials.ReflectApply(cleanup, undefined, [held]));
      return primordials.ReflectConstruct(target, [run], newTarget);
    },
  });
  primordials.ObjectDefineProperty(globalThis, 'FinalizationRegistry', {
    value: Wrapped,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  primordials.ObjectDefineProperty(Native.prototype, 'constructor', {
    value: Wrapped,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}
