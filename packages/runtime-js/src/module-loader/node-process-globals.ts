import { readRuntimeGlobal } from '../internal/worker-globals.ts';

const reflectDefinePropertyPrimordial = Reflect.defineProperty;
const reflectDeletePropertyPrimordial = Reflect.deleteProperty;
const reflectGetOwnPropertyDescriptorPrimordial = Reflect.getOwnPropertyDescriptor;

// Node v24 lib/internal/process/execution.js runScriptInContext: the globals `[eval]` defines.
export const NODE_EVAL_CJS_BINDINGS = [
  'require',
  'module',
  'exports',
  '__filename',
  '__dirname',
] as const;
const ERROR_STACK_SLOTS = ['prepareStackTrace', 'stackTraceLimit'] as const;
const ErrorPrimordial = Error;

/**
 * A host running Node processes in place in a reused realm opens this before
 * guest code: rifty's console `require` mirror is hidden (a Node process has no
 * global `require`); an eval's bindings and the process's `Error.prepareStackTrace` /
 * `Error.stackTraceLimit` (ADR-0581: each Node process starts with the default) end
 * with the process. The restore puts
 * the realm back (a guest value survives) and names a binding it could not
 * return (a guest made it non-configurable), else null.
 */
export function captureNodeProcessGlobals(evaluates: boolean): () => string | null {
  const consoleRequire = readRuntimeGlobal('require');
  const mirror = reflectGetOwnPropertyDescriptorPrimordial(globalThis, 'require');
  const hidden =
    consoleRequire !== null &&
    mirror?.value === consoleRequire &&
    reflectDeletePropertyPrimordial(globalThis, 'require');
  const prior = evaluates
    ? NODE_EVAL_CJS_BINDINGS.map(
        (key) => [key, reflectGetOwnPropertyDescriptorPrimordial(globalThis, key)] as const,
      )
    : [];
  const errorSlots = ERROR_STACK_SLOTS.map(
    (key) => [key, reflectGetOwnPropertyDescriptorPrimordial(ErrorPrimordial, key)] as const,
  );
  return () => {
    let unrestored: string | null = null;
    for (const [key, descriptor] of errorSlots) {
      const restored =
        descriptor === undefined
          ? reflectDeletePropertyPrimordial(ErrorPrimordial, key)
          : reflectDefinePropertyPrimordial(ErrorPrimordial, key, descriptor);
      if (!restored) unrestored ??= `Error.${key}`;
    }
    for (const [key, descriptor] of prior) {
      const restored =
        descriptor === undefined
          ? reflectDeletePropertyPrimordial(globalThis, key)
          : reflectDefinePropertyPrimordial(globalThis, key, descriptor);
      if (!restored) unrestored ??= key;
    }
    if (
      hidden &&
      mirror !== undefined &&
      reflectGetOwnPropertyDescriptorPrimordial(globalThis, 'require') === undefined &&
      !reflectDefinePropertyPrimordial(globalThis, 'require', mirror)
    )
      unrestored ??= 'require';
    return unrestored;
  };
}
