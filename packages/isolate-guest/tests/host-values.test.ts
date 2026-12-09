// The host-function value codec (ADR-0591 §5): what an honest encoder writes decodes to the same
// value; anything else is refused, before a getter or trap runs, and bytes it never writes are
// malformed. Node's own `util.types.isProxy` is the consumer's Proxy test.
import { types } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  HostValueMalformed,
  HostValueRefusal,
  MAX_HOST_DEPTH,
  MAX_HOST_VALUE_BYTES,
  decodeHostValue,
  encodeHostValue,
} from '../src/host-values.ts';

const encode = (v: unknown) => encodeHostValue(v, types.isProxy);
const refusal = (v: unknown): HostValueRefusal => {
  try {
    encode(v);
  } catch (error) {
    if (error instanceof HostValueRefusal) return error;
    throw error;
  }
  throw new Error('crossed');
};
const nest = (n: number): unknown => (n === 0 ? 0 : [nest(n - 1)]);

describe('host values: round trip', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['booleans', [true, false]],
    ['-0, NaN, ±Infinity', [-0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]],
    ['latin1 and wide strings, a lone surrogate', ['', 'ÿ', 'Ā€', '\ud800x']],
    ['bytes of a view', new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4)],
    ['a Buffer', Buffer.from('ab')],
    ['undefined inside', { a: undefined, b: [undefined] }],
    ['integer-like keys', { 2: 'b', 1: 'a', x: 'c' }],
    [`nesting ${MAX_HOST_DEPTH}`, nest(MAX_HOST_DEPTH)],
  ])('%s', (_name, value) => {
    const back = decodeHostValue(encode(value));
    const expected = value instanceof Uint8Array ? new Uint8Array(value) : (value as unknown);
    expect(back).toEqual(expected);
    // -0 and NaN exactly: `toEqual` does not tell -0 from 0.
    if (Array.isArray(value))
      value.forEach((v, i) => {
        if (typeof v === 'number') expect(Object.is((back as unknown[])[i], v)).toBe(true);
      });
  });

  it('bytes come back as a plain Uint8Array of exactly their own buffer', () => {
    const back = decodeHostValue(encode(Buffer.from('abc'))) as Uint8Array;
    expect(Object.getPrototypeOf(back)).toBe(Uint8Array.prototype);
    expect(back.buffer.byteLength).toBe(3);
  });

  it('__proto__ is an ordinary own key, defined, never set', () => {
    const value = JSON.parse('{"__proto__":{"polluted":1},"x":1}');
    const back = decodeHostValue(encode(value)) as Record<string, unknown>;
    expect(Object.getOwnPropertyNames(back)).toEqual(['__proto__', 'x']);
    expect(Object.getPrototypeOf(back)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('host values: refused before anything of the value runs', () => {
  it('a getter does not run; a Proxy trap does not run', () => {
    let ran = false;
    expect(
      refusal({
        get g() {
          ran = true;
          return 1;
        },
      }).limit,
    ).toBe(false);
    const proxy = new Proxy(
      {},
      {
        ownKeys() {
          ran = true;
          return [];
        },
        getPrototypeOf() {
          ran = true;
          return Object.prototype;
        },
      },
    );
    expect(refusal(proxy).detail).toBe('value is a Proxy');
    expect(ran).toBe(false);
  });

  it.each([
    [
      'a cycle',
      (() => {
        const o: Record<string, unknown> = {};
        o.o = o;
        return o;
      })(),
      'value.o is cyclic',
    ],
    // biome-ignore lint/suspicious/noSparseArray: the hole is the case.
    ['a hole', [1, , 2], 'value has holes or named properties'],
    [
      'a null prototype',
      Object.create(null),
      'value is not a plain object, an array or a Uint8Array',
    ],
    ['a nested function', { a: [{ f() {} }] }, 'value.a[0].f is a function'],
  ])('%s: a TypeError-class refusal with its path', (_name, value, detail) => {
    const r = refusal(value);
    expect([r.limit, r.detail]).toEqual([false, detail]);
  });

  it(`nesting past ${MAX_HOST_DEPTH} and size past ${MAX_HOST_VALUE_BYTES} are limits`, () => {
    expect(refusal(nest(MAX_HOST_DEPTH + 1)).limit).toBe(true);
    expect(refusal(new Uint8Array(MAX_HOST_VALUE_BYTES - 4)).limit).toBe(true);
    expect(encode(new Uint8Array(MAX_HOST_VALUE_BYTES - 5)).byteLength).toBe(MAX_HOST_VALUE_BYTES);
    // A string is refused by its length before its bytes are written.
    expect(refusal('x'.repeat(MAX_HOST_VALUE_BYTES - 4)).limit).toBe(true);
  });
});

describe('host values: bytes an honest encoder never writes are malformed', () => {
  it.each([
    ['empty', []],
    ['an unknown tag', [0xff]],
    ['trailing bytes', [0, 0]],
    ['a string past the end', [5, 9, 0, 0, 0, 65]],
    ['a count past the rest', [8, 0xff, 0xff, 0xff, 0x7f]],
    ['a key that is not a string', [9, 1, 0, 0, 0, 0, 0]],
    ['a duplicate key', [9, 2, 0, 0, 0, 5, 1, 0, 0, 0, 97, 0, 5, 1, 0, 0, 0, 97, 0]],
    ['nesting past the bound', [...new Array(MAX_HOST_DEPTH + 1).fill([8, 1, 0, 0, 0]).flat(), 0]],
  ])('%s', (_name, bytes) => {
    expect(() => decodeHostValue(Uint8Array.from(bytes as number[]))).toThrow(HostValueMalformed);
  });

  it('the check alone (build false) refuses the same bytes it is handed, a duplicate key aside', () => {
    expect(() => decodeHostValue(Uint8Array.of(0xff), false)).toThrow(HostValueMalformed);
    expect(() => decodeHostValue(encode({ a: [1, 'x'] }), false)).not.toThrow();
  });
});
