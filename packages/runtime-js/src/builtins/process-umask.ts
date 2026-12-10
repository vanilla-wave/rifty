/**
 * `process.umask` — Node's `wrappedUmask` → `parseFileMode('mask')`. The realm's mask (Linux
 * default 0o022, as the process's cwd: one per realm); `node:fs` creates under it (ADR-0596).
 */
import { invalidArgType, outOfRange } from '../internal/node-received.ts';
import { inspect } from '../repl/inspect.ts';

let currentMask = 0o022;

/** The mask `node:fs` applies to a create `mode`. */
export function currentUmask(): number {
  return currentMask;
}

/** A create `mode` under the mask. */
export const masked = (mode: number): number => mode & 0o7777 & ~currentMask;

/** Node's `parseFileMode`: an octal string or a uint32 (`value ?? def`). */
export function parseFileMode(value: unknown, name: string, def?: number): number {
  let mode = value ?? def;
  const what = name.includes('.') ? `property '${name}'` : `argument '${name}'`;
  if (typeof mode === 'string') {
    if (!/^[0-7]+$/.test(mode)) {
      const shown = inspect(mode);
      throw Object.assign(
        new TypeError(
          `The ${what} must be a 32-bit unsigned integer or an octal string. Received ${shown.length > 128 ? `${shown.slice(0, 128)}...` : shown}`,
        ),
        { code: 'ERR_INVALID_ARG_VALUE' },
      );
    }
    mode = Number.parseInt(mode, 8);
  }
  const typed = name.includes('.') ? `"${name}" property` : `"${name}" argument`;
  if (typeof mode !== 'number') throw invalidArgType(typed, 'of type number', mode);
  if (!Number.isInteger(mode)) throw outOfRange(name, 'an integer', mode);
  if (mode < 0 || mode > 0xffffffff) throw outOfRange(name, '>= 0 && <= 4294967295', mode);
  return mode;
}

/** Set (umask(2) keeps the low 9 bits) and return the previous mask; no argument reads it. */
export function wrappedUmask(mask?: unknown): number {
  const previous = currentMask;
  if (mask !== undefined) currentMask = parseFileMode(mask, 'mask') & 0o777;
  return previous;
}
