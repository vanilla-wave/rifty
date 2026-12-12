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
const ErrorPrimordial = Error;

/**
 * A host running Node processes in place in a reused realm opens this before
 * guest code: rifty's console `require` mirror is hidden (a Node process has no
 * global `require`). Eval bindings, Error stack slots (ADR-0581) and the supplied
 * process's platform and architecture (ADR-0601) are restored on exit.
 * `unrestored` names a binding it could not return (a guest made it
 * non-configurable). `retire` says a process or Error slot (any attribute) or
 * `Error`'s extensibility changed and could not be put back (a frozen,
 * sealed or non-extensible `Error`): the program's own result stands, the
 * realm must not serve the next process.
 */
export interface NodeProcessGlobalsRestore {
  readonly unrestored: string | null;
  readonly retire: boolean;
  /**
   * A slot whose value (or accessors) could not be put back, in words, e.g.
   * `Error.prepareStackTrace = f; Object.freeze(Error)`: a later in-place process would
   * observe this process's value. Only attributes or extensibility lost (a sealed but
   * writable slot gets its value back): null.
   */
  readonly lostValue: string | null;
}

export function captureNodeProcessGlobals(
  evaluates: boolean,
  process?: object,
): () => NodeProcessGlobalsRestore {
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
  const restoreErrors = captureSlots(ErrorPrimordial, 'Error', [
    'prepareStackTrace',
    'stackTraceLimit',
  ]);
  const restoreIdentity = process && captureNodeProcessIdentity(process);
  const errorExtensible = reflectIsExtensiblePrimordial(ErrorPrimordial);
  return () => {
    let unrestored: string | null = null;
    const errors = restoreErrors();
    const identity = restoreIdentity?.();
    const retire =
      errors.retire ||
      identity?.retire === true ||
      (errorExtensible && !reflectIsExtensiblePrimordial(ErrorPrimordial));
    const lostValue = errors.lostValue ?? identity?.lostValue ?? null;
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

/** runBin shares only the identity slots. Its global require and Error lifetime are unchanged. */
export function captureNodeProcessIdentity(process: object) {
  return captureSlots(process, 'process', ['arch', 'platform']);
}

function captureSlots(target: object, name: string, keys: readonly string[]) {
  const slots = keys.map(
    (key) => [key, reflectGetOwnPropertyDescriptorPrimordial(target, key)] as const,
  );
  return () => {
    let retire = false;
    let lostValue: string | null = null;
    for (const [key, descriptor] of slots) {
      const now = reflectGetOwnPropertyDescriptorPrimordial(target, key);
      if (sameDescriptor(now, descriptor)) continue;
      const restored =
        descriptor === undefined
          ? reflectDeletePropertyPrimordial(target, key)
          : reflectDefinePropertyPrimordial(target, key, descriptor);
      if (restored) continue;
      retire = true;
      // The attributes stay lost; the value may still go back alone (a sealed but writable slot).
      if (descriptor !== undefined && now !== undefined) {
        const valueOnly: PropertyDescriptor =
          'value' in descriptor
            ? { value: descriptor.value }
            : { get: descriptor.get, set: descriptor.set };
        reflectDefinePropertyPrimordial(target, key, valueOnly);
      }
      const after = reflectGetOwnPropertyDescriptorPrimordial(target, key);
      if (!sameValue(after, descriptor)) lostValue ??= lostValueCase(name, key, descriptor, after);
    }
    return { retire, lostValue };
  };
}

/** What this process left, in words: why the slot's value cannot go back. */
function lostValueCase(
  name: string,
  key: string,
  before: PropertyDescriptor | undefined,
  after: PropertyDescriptor | undefined,
): string {
  const slot = `${name}.${key}`;
  if (before === undefined) return `${slot} added as a non-configurable property`;
  if (after === undefined) return `${slot} deleted while ${name} is not extensible`;
  if ('value' in after) return `${slot} changed and made read-only and non-configurable`;
  // V8 reads `stackTraceLimit` as data only: a getter, even one reading the old value, is a change.
  return `${slot} replaced by a non-configurable accessor`;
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
