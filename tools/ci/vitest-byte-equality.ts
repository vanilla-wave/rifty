// Vitest setup (root vitest.config.ts, projects' `setupFiles`): `toEqual`/`toStrictEqual` compare two byte
// arrays of one class by their bytes. Vitest's generic walk costs ~1.6 s per MiB, synchronously
// (no macrotask turn, so no test timeout can fire): a 13.9 MB esbuild.wasm compared twice held
// one row 41 s locally, 92 s in CI, green past its 5 s timeout. Same verdict, other classes and
// any mixed pair (Buffer vs Uint8Array under toStrictEqual) keep Vitest's own rules. Known limit:
// an own non-index key on a byte array is not compared (reading keys is the walk's cost).
import { expect } from 'vitest';

function bytes(view: Uint8Array): Buffer {
  return Buffer.from(view.buffer, view.byteOffset, view.byteLength);
}

function byteArraysEqual(a: unknown, b: unknown): boolean | undefined {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return undefined;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return undefined;
  return bytes(a).equals(bytes(b));
}

expect.addEqualityTesters([byteArraysEqual]);
