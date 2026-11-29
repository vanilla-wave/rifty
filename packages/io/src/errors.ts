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
 * defines it with this symbol, never its own.
 */
export const kIsNodeError: unique symbol = Symbol('kIsNodeError');
