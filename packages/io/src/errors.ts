/**
 * Standard error thrown when a feature is intentionally not implemented yet
 * (so the gap is loud, not silent). The `feature` argument should follow
 * `module.method` form (e.g. `'fs.watch'`).
 */
const defineOwnProperty = Object.defineProperty;

export class NotImplementedError extends Error {
  readonly feature: string;

  constructor(feature: string, hint?: string) {
    const detail = hint ? ` (${hint})` : '';
    super(`Not implemented: ${feature}${detail}`);
    // Defined, not assigned: a guest's frozen `Error.prototype` makes `name` read-only there.
    defineOwnProperty(this, 'name', {
      value: 'NotImplementedError',
      writable: true,
      enumerable: true,
      configurable: true,
    });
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
