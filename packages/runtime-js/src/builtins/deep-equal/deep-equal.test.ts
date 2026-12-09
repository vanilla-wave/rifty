import nodeAssert from 'node:assert';
/**
 * The generated comparison (ADR-0593) against this Node's own, in one process: every ordered pair
 * of a value pool, loose / strict / skipPrototype / partial, rifty's verdict equals Node's — values
 * from another realm (`vm`), Proxies, forged `Symbol.toStringTag`s and keys around the array-index
 * edge included. The per-host lanes run the shapes table (`tests/fixtures/deep-equal/shapes.cjs`);
 * the declared rows (`declared.cjs`, both answers pinned in `declared.json`) run here in process.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import nodeUtil from 'node:util';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import riftyAssert from '../assert.ts';
import riftyBuffer from '../buffer.ts';
import { types } from '../util-types.ts';
import riftyUtil from '../util.ts';
import {
  KEY_LIST_BOUND,
  isDeepEqual,
  isDeepStrictEqual,
  isPartialStrictEqual,
} from './bindings.ts';

const other = vm.createContext();
const there = <T>(code: string): T => vm.runInContext(code, other) as T;
const sym = Symbol('s');
const withKeys = <T extends object>(value: T, keys: Record<PropertyKey, unknown>): T =>
  Object.assign(value, keys);

/** Fresh values per call: a pair never shares a mutable member by accident. */
const pool = (): unknown[] => [
  0,
  -0,
  '0',
  null,
  undefined,
  Number.NaN,
  1n,
  {},
  Object.create(null),
  { a: 1 },
  { a: '1' },
  [],
  [1],
  ['1'],
  // biome-ignore lint/suspicious/noSparseArray: a hole is the shape under test
  [, 1],
  [undefined, 1],
  withKeys([1], { '4294967295': 1 }),
  withKeys([1], { '4294967294': 1 }),
  withKeys([1], { '01': 1 }),
  withKeys([1], { [sym]: 1 }),
  new Proxy([1, 2], {}),
  new Proxy({ a: 1 }, {}),
  new Uint8Array([1, 2]),
  withKeys(new Uint8Array([1, 2]), { x: 1 }),
  withKeys(new Uint8Array([1, 2]), { [sym]: 1 }),
  new Int8Array([1, 2]),
  new Float32Array([-0]),
  new Float32Array([0]),
  new DataView(new Uint8Array([1, 2]).buffer),
  new Uint8Array([1, 2]).buffer,
  Buffer.from([1, 2]),
  new Date(0),
  withKeys(new Date(0), { x: 1 }),
  /a/g,
  new Map([[1, { a: 1 }]]),
  new Map([['1', { a: 1 }]]),
  new Map([[{ k: 1 }, 1]]),
  new Set([1, { a: 1 }]),
  new Set(['1', { a: 1 }]),
  new Number(1),
  new String('1'),
  Object(1n),
  new Error('a'),
  new TypeError('a'),
  new Error('a', { cause: 1 }),
  new URL('http://a/'),
  new URL('http://b/'),
  { href: 'http://a/', protocol: 'http:' },
  { [Symbol.toStringTag]: 'Date' },
  { [Symbol.toStringTag]: 'Map' },
  Object.create(Map.prototype),
  Object.create(Error.prototype),
  new (class Tagged extends Map<unknown, unknown> {
    override get [Symbol.toStringTag]() {
      return 'Tagged';
    }
  })([[1, 1]]),
  new WeakMap(),
  Promise.resolve(1),
  there('({ a: 1 })'),
  there('[1]'),
  there('new Date(0)'),
  there('new Map([[1, { a: 1 }]])'),
  there('new Set([1])'),
  there("new Error('a')"),
  there('new Number(1)'),
  there('/a/g'),
  there('new Uint8Array([1, 2])'),
  there('new Uint8Array([1, 2]).buffer'),
  there('Object.create(null)'),
];

const verdict = (fn: () => unknown): string => {
  try {
    return fn() === false ? 'F' : 'T';
  } catch (e) {
    const code = (e as { code?: string }).code;
    return code === 'ERR_ASSERTION' ? 'F' : `throw ${String(e)} ${code}`;
  }
};

describe('generated comparison equals this Node', () => {
  it('every ordered pair of the pool, every mode', () => {
    expect(process.version).toBe('v24.16.0');
    const a = pool();
    const b = pool();
    const differs: string[] = [];
    for (let i = 0; i < a.length; i++) {
      for (let j = 0; j < b.length; j++) {
        const x = a[i];
        const y = b[j];
        const rows: [string, () => unknown, () => unknown][] = [
          ['loose', () => isDeepEqual(x, y), () => nodeAssert.deepEqual(x, y)],
          ['strict', () => isDeepStrictEqual(x, y), () => nodeUtil.isDeepStrictEqual(x, y)],
          [
            'skipPrototype',
            () => isDeepStrictEqual(x, y, true),
            () => (nodeUtil.isDeepStrictEqual as (...v: unknown[]) => boolean)(x, y, true),
          ],
          [
            'partial',
            () => isPartialStrictEqual(x, y),
            () => nodeAssert.partialDeepStrictEqual(x, y),
          ],
        ];
        for (const [mode, rifty, node] of rows) {
          const r = verdict(rifty);
          const n = verdict(node);
          if (r !== n) differs.push(`${mode} [${i}] vs [${j}]: rifty ${r}, Node ${n}`);
        }
      }
    }
    expect(differs).toEqual([]);
  });

  it('cycles found only after the first pass overflows the stack, as Node', () => {
    const make = (n: number) => {
      const root: { next?: unknown; v: number } = { v: n };
      let at = root;
      for (let k = 0; k < 200; k++) {
        const next = { v: k };
        at.next = next;
        at = next;
      }
      at.next = root;
      return root;
    };
    expect(isDeepStrictEqual(make(1), make(1))).toBe(nodeUtil.isDeepStrictEqual(make(1), make(1)));
    expect(isDeepStrictEqual(make(1), make(2))).toBe(nodeUtil.isDeepStrictEqual(make(1), make(2)));
  });
});

describe('util.types: internal slots, not the toString brand', () => {
  it("answers as this Node's util.types for forged tags and other realms", () => {
    const names = Object.keys(types).filter((n) => n !== 'isProxy') as (keyof typeof types)[];
    const differs: string[] = [];
    for (const value of pool())
      for (const name of names) {
        const nodeFn = (nodeUtil.types as unknown as Record<string, (v: unknown) => boolean>)[name];
        if (nodeFn === undefined) continue;
        const r = (types[name] as (v: unknown) => boolean)(value);
        if (r !== nodeFn(value)) differs.push(`${name}(${nodeUtil.inspect(value)}): rifty ${r}`);
      }
    expect(differs).toEqual([]);
  });
});

const fixture = (name: string): string =>
  readFileSync(new URL(`../../../tests/fixtures/deep-equal/${name}`, import.meta.url), 'utf8');

describe('the declared rows and the key-list bound', () => {
  it('the fixtures name the bound bindings.ts uses', () => {
    expect(fixture('shapes.cjs')).toContain(`\nconst BOUND = ${KEY_LIST_BOUND};\n`);
    expect(fixture('declared.cjs')).toContain(`\nconst ABOVE = ${KEY_LIST_BOUND} + 1;\n`);
  });

  it('declared.cjs: Node and rifty each give their pinned answer', () => {
    const pinned = JSON.parse(fixture('declared.json')) as { node: string[]; rifty: string[] };
    const run = (req: (id: string) => unknown, buffer: unknown): string[] => {
      const out: string[] = [];
      const log = (...parts: unknown[]) => out.push(parts.join(' '));
      new Function('require', 'console', 'Buffer', fixture('declared.cjs'))(req, { log }, buffer);
      return out;
    };
    const rifty: Record<string, unknown> = { assert: riftyAssert, util: riftyUtil };
    expect(run(createRequire(import.meta.url), Buffer)).toEqual(pinned.node);
    expect(run((id) => rifty[id], riftyBuffer.Buffer)).toEqual(pinned.rifty);
  });
});
