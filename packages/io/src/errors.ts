/**
 * Standard error thrown when a feature is intentionally not implemented yet
 * (so the gap is loud, not silent). The `feature` argument should follow
 * `module.method` form (e.g. `'fs.watch'`).
 */
export class NotImplementedError extends Error {
  readonly feature: string;

  constructor(feature: string, hint?: string) {
    const detail = hint ? ` (${hint})` : '';
    super(`Not implemented: ${feature}${detail}`);
    this.name = 'NotImplementedError';
    this.feature = feature;
  }
}

/**
 * Node's `internal/errors` `kIsNodeError`, one per realm (ADR-0581): the realm stack hook prints
 * `Name [CODE]: message` for an error that has it, so every rifty copy of Node's error classes
 * defines it with this symbol, never its own. Realm-wide: a second bundle's copy of this module
 * in the same realm reads the first one's symbol from its registry slot.
 */
export const kIsNodeError: symbol = realmNodeErrorSymbol();

function realmNodeErrorSymbol(): symbol {
  const slot = Symbol.for('rifty.io.kIsNodeError.v1');
  const published: unknown = Reflect.get(globalThis, slot);
  if (typeof published === 'symbol') return published;
  const created = Symbol('kIsNodeError');
  Reflect.defineProperty(globalThis, slot, {
    value: created,
    configurable: false,
    enumerable: false,
    writable: false,
  });
  return created;
}

/** Registry slot of the realm's `Error.prepareStackTrace` owner (runtime-js `internal/error-stack-hook.ts`). */
export const STACK_HOOK_OWNER = Symbol.for('rifty.runtime-js.error-stack-hook.v1');

const ErrorCtor = Error;
const getOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor;

/**
 * Node's fallback for its own errors (ADR-0581): with no function in
 * `Error.prepareStackTrace`, Node still formats `Name [CODE]: message`; V8
 * without Node's callback keeps a header fixed at construction. Every copy of
 * Node's error classes calls this where Node's code fixes an error's frames
 * (the end of a constructor, after `Error.captureStackTrace`): with the slot
 * empty it settles the stack through the realm default now (header right,
 * fixed at that point); otherwise it does nothing and the stack stays lazy.
 */
export function settleNodeErrorStack(error: object): void {
  const slot = getOwnPropertyDescriptor(ErrorCtor, 'prepareStackTrace');
  if (slot !== undefined && (typeof slot.value === 'function' || slot.get !== undefined)) return;
  const owner = Reflect.get(globalThis, STACK_HOOK_OWNER) as
    | { readonly settle?: (error: object) => void }
    | undefined;
  owner?.settle?.(error);
}
