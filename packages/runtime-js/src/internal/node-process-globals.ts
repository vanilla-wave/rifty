import { readRuntimeGlobal } from './worker-globals.ts';

const reflectDefinePropertyPrimordial = Reflect.defineProperty;
const reflectDeletePropertyPrimordial = Reflect.deleteProperty;
const reflectGetOwnPropertyDescriptorPrimordial = Reflect.getOwnPropertyDescriptor;
const reflectIsExtensiblePrimordial = Reflect.isExtensible;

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
 * with the process. The restore puts the realm back (a guest value survives):
 * `unrestored` names a binding it could not return (a guest made it
 * non-configurable); `retire` says an Error slot (any attribute) or
 * `Error`'s extensibility changed and could not be put back (a frozen,
 * sealed or non-extensible `Error`): the program's own result stands, the
 * realm must not serve the next process.
 */
export interface NodeProcessGlobalsRestore {
  readonly unrestored: string | null;
  readonly retire: boolean;
  /**
   * The value (or accessors) of an Error slot that could not be put back, e.g.
   * `Error.prepareStackTrace = f; Object.freeze(Error)`: a later in-place process would
   * observe this process's value. Only attributes or extensibility lost: null.
   */
  readonly lostValue: string | null;
}

export function captureNodeProcessGlobals(evaluates: boolean): () => NodeProcessGlobalsRestore {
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
  const errorExtensible = reflectIsExtensiblePrimordial(ErrorPrimordial);
  return () => {
    let unrestored: string | null = null;
    let retire = false;
    let lostValue: string | null = null;
    for (const [key, descriptor] of errorSlots) {
      const now = reflectGetOwnPropertyDescriptorPrimordial(ErrorPrimordial, key);
      if (sameDescriptor(now, descriptor)) continue;
      const restored =
        descriptor === undefined
          ? reflectDeletePropertyPrimordial(ErrorPrimordial, key)
          : reflectDefinePropertyPrimordial(ErrorPrimordial, key, descriptor);
      if (restored) continue;
      retire = true;
      if (!sameValue(now, descriptor)) lostValue ??= `Error.${key}`;
    }
    if (errorExtensible && !reflectIsExtensiblePrimordial(ErrorPrimordial)) retire = true;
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
    return { unrestored, retire, lostValue };
  };
}

/** Same presence and value (or accessors), attributes aside. */
function sameValue(a: PropertyDescriptor | undefined, b: PropertyDescriptor | undefined) {
  if (a === undefined || b === undefined) return a === b;
  return a.value === b.value && a.get === b.get && a.set === b.set;
}

/** The whole descriptor: value or accessors and every attribute. */
function sameDescriptor(a: PropertyDescriptor | undefined, b: PropertyDescriptor | undefined) {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.value === b.value &&
    a.get === b.get &&
    a.set === b.set &&
    a.writable === b.writable &&
    a.enumerable === b.enumerable &&
    a.configurable === b.configurable
  );
}
