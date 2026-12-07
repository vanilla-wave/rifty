import { describe, expect, it } from 'vitest';

// Through `expect` only: the tester is the one setupFiles registered, not an import of it here.
describe('byte-array equality tester (vitest.workspace.ts setupFiles)', () => {
  it('is registered: a byte array is judged by its bytes alone', () => {
    // Vitest's own walk also compares own non-index keys; the tester does not (known limit).
    const tagged = Object.assign(Uint8Array.from([1]), { tag: 'x' });
    expect(tagged).toEqual(Uint8Array.from([1]));
  });

  it('sees one differing byte or length, nested or not', () => {
    const a = Uint8Array.from([1, 2, 3]);
    expect(Uint8Array.from([1, 2, 3])).toEqual(a);
    expect(Uint8Array.from([1, 2, 4])).not.toEqual(a);
    expect({ f: Uint8Array.from([1, 2]) }).not.toEqual({ f: Uint8Array.from([1, 2, 0]) });
    expect({ f: Uint8Array.from([9]) }).toStrictEqual({ f: Uint8Array.from([9]) });
  });

  it('compares a view by its own bytes, not its backing buffer', () => {
    const backing = Uint8Array.from([7, 1, 2, 7]);
    expect(backing.subarray(1, 3)).toEqual(Uint8Array.from([1, 2]));
    expect(backing.subarray(0, 2)).not.toEqual(Uint8Array.from([1, 2]));
  });

  it('leaves mixed classes to Vitest: Buffer is not a Uint8Array under toStrictEqual', () => {
    expect(Buffer.from([1])).not.toStrictEqual(Uint8Array.from([1]));
  });
});
