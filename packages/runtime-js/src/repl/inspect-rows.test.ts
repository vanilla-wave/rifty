/**
 * Public inspect held still (PR #482 review round 4): `node:events` is Node's file with its own
 * emitter namer, so `util.inspect`/`console.log` print what main `4f5ef7884` printed. Each value at
 * depths -1, 0 (inside an object) and 3, plus the round's programs; `inspect-rows.json` was written by
 * main's `inspect.ts`. A change of inspect rewrites it (`INSPECT_ROWS_WRITE=1`) in its own PR.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { Buffer, EventEmitter } from '@riftydev/io';
import { describe, expect, it } from 'vitest';
import { formatArgs, inspect } from './inspect.ts';

const PINS = new URL('./inspect-rows.json', import.meta.url);

const keyed = <T extends object>(value: T): T => Object.assign(value, { k: 1 });
const throwing = (target: object, trap: string): object =>
  new Proxy(target, {
    [trap]() {
      throw new Error(trap);
    },
  });
const revoked = (): object => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
};
const stacked = (error: Error): Error => Object.assign(error, { stack: 'STACK' });
class Sub extends Error {}
class MyMap extends Map<unknown, unknown> {}
class MyArray extends Array<unknown> {}
class MyDate extends Date {}
class Foo {}
class StaticName {
  static get name() {
    return 'dyn';
  }
  readonly field = 1;
}
class NumberName {
  static name = 5;
  readonly field = 1;
}
const nullProto = () => Object.create(null) as object;

/** Value makers by label. */
const VALUES: Readonly<Record<string, () => unknown>> = {
  undefined: () => undefined,
  null: () => null,
  number: () => 1.5,
  'negative zero': () => -0,
  bigint: () => 3n,
  string: () => "a'b",
  symbol: () => Symbol('s'),
  function: () => function app() {},
  'function keyed': () => keyed(function app() {}),
  'class keyed': () => keyed(class A {}),
  'async function keyed': () => keyed(async function f() {}),
  'class static get name': () => StaticName,
  'class static name 5': () => NumberName,
  'function accessor name': () => Object.defineProperty(() => {}, 'name', { get: () => 'dyn' }),
  promise: () => Promise.resolve(),
  'promise keyed': () => keyed(Promise.resolve()),
  date: () => new Date(0),
  'date keyed': () => keyed(new Date(0)),
  'date invalid': () => new Date(Number.NaN),
  'date invalid keyed': () => keyed(new Date(Number.NaN)),
  'date subclass keyed': () => keyed(new MyDate(0)),
  'Date.prototype object': () => Object.create(Date.prototype),
  error: () => stacked(new Error('m')),
  'error keyed': () => keyed(stacked(new Error('m'))),
  'error subclass coded': () => Object.assign(stacked(new Sub('m')), { code: 1 }),
  'error numeric stack': () => Object.assign(new Error('m'), { stack: 5 }),
  'error no stack': () => Object.assign(new Error('m'), { stack: undefined }),
  regexp: () => /x/,
  'regexp keyed': () => keyed(/x/),
  array: () => Object.assign([1], { 2: 'a' }),
  'array empty': () => [],
  'array keyed': () => keyed([]),
  'array subclass': () => MyArray.from([1]),
  'array null prototype': () => Object.setPrototypeOf([1], null),
  map: () => new Map([[1, 2]]),
  'map empty': () => new Map(),
  'map keyed': () => keyed(new Map()),
  'map subclass keyed': () => keyed(new MyMap()),
  'map 40': () => new Map(Array.from({ length: 40 }, (_, i) => [i, i])),
  set: () => new Set([1]),
  'set keyed': () => keyed(new Set()),
  'set 40': () => new Set(Array.from({ length: 40 }, (_, i) => i)),
  buffer: () => Buffer.from('ab'),
  'buffer keyed': () => keyed(Buffer.from('ab')),
  uint8array: () => new Uint8Array(2),
  'uint8array empty': () => new Uint8Array(0),
  arraybuffer: () => new ArrayBuffer(2),
  object: () => ({ a: 1 }),
  'object empty': () => ({}),
  'object getter': () => ({
    get g() {
      return 1;
    },
  }),
  'object symbol key': () => ({ [Symbol('a')]: 1 }),
  'object circular': () => {
    const o: Record<string, unknown> = {};
    o.self = o;
    return o;
  },
  'object 40 keys': () => Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, i])),
  instance: () => keyed(new Foo()),
  'instance empty': () => new Foo(),
  'anonymous instance': () => keyed(new (class {})()),
  'null prototype': nullProto,
  'null prototype keyed': () => keyed(nullProto()),
  'own constructor': () => ({ constructor: Array, x: 1 }),
  'prototype object': () => {
    function Old() {}
    Old.prototype = { constructor: Old, x() {} };
    return Old.prototype;
  },
  'boxed number': () => new Number(5),
  'boxed string': () => new String('ab'),
  weakmap: () => new WeakMap(),
  generator: () => (function* () {})(),
  arguments: () => new Function('return arguments')(1),
  Math: () => Math,
  toStringTag: () => keyed({ [Symbol.toStringTag]: 'Tag' }),
  'proxy object': () => new Proxy({ x: 1 }, {}),
  'proxy empty': () => new Proxy({}, {}),
  'proxy array': () => new Proxy([1], {}),
  'proxy function': () => new Proxy(function f() {}, {}),
  'proxy revoked': revoked,
  ...Object.fromEntries(
    ['getPrototypeOf', 'getOwnPropertyDescriptor', 'ownKeys', 'get'].flatMap((trap) => [
      [`proxy throwing ${trap}`, () => throwing({ a: 1 }, trap)],
      [`proxy array throwing ${trap}`, () => throwing([1], trap)],
      [`proxy function throwing ${trap}`, () => throwing(function f() {}, trap)],
      [`proxy Map throwing ${trap}`, () => throwing(new Map(), trap)],
    ]),
  ),
};

const bound = (target: object): object =>
  new Proxy(target, {
    get(t, k) {
      const v = Reflect.get(t, k, t) as unknown;
      return typeof v === 'function' ? (v as () => unknown).bind(t) : v;
    },
  });
class OwnIteration extends Map<unknown, unknown> {
  override get size(): number {
    return 1;
  }
  override *[Symbol.iterator](): MapIterator<[unknown, unknown]> {
    yield [1, 2];
  }
}
/** The round's programs (`console.log` of the arguments, or an inspect with options). */
const PROGRAMS: Readonly<Record<string, () => string>> = {
  // (Within depth an emitter prints its own store: Node's fields, not main's.)
  'EventEmitter.prototype, depth 0': () =>
    inspect({ p: EventEmitter.prototype, e: new EventEmitter() }, { depth: 0 }),
  'Proxy with bound methods over a Map': () => formatArgs([bound(new Map([['a', 1]]))]),
  'Proxy with bound methods over a Set, nested': () => formatArgs([{ s: bound(new Set([1])) }]),
  'Map subclass with its own size and iterator': () => formatArgs([new OwnIteration([[9, 9]])]),
  'a 16 MiB typed array past depth': () =>
    formatArgs([{ a: { b: { c: { HEAPU8: new Uint8Array(16777216) } } } }]),
  'a 16 MiB typed array, depth 0': () =>
    inspect({ HEAPU8: new Uint8Array(16777216) }, { depth: 0 }),
  'a coded error at the default depth': () =>
    formatArgs([
      { req: { ctx: { meta: { err: Object.assign(stacked(new Error('m')), { code: 'E' }) } } } },
    ]),
  'an instance past the default depth': () =>
    formatArgs([{ a: { b: { c: { u: keyed(new Foo()) } } } }]),
  'Proxy whose ownKeys throws on the third call': () => {
    let calls = 0;
    const p = new Proxy(
      {},
      {
        ownKeys(t) {
          if (++calls === 3) throw new Error('third');
          return Reflect.ownKeys(t);
        },
      },
    );
    return `${inspect(p, { depth: -1 })} ${calls}`;
  },
  'a guest proxy-identity global': () => {
    const key = Symbol.for('rifty.proxy-identity');
    const g = globalThis as unknown as Record<symbol, unknown>;
    const had = Object.getOwnPropertyDescriptor(g, key);
    Object.defineProperty(g, key, { value: { isProxy: 1 }, configurable: true });
    try {
      return inspect({ a: 1 }, { depth: -1 });
    } finally {
      if (had) Object.defineProperty(g, key, had);
      else delete g[key];
    }
  },
};

function rows(): Record<string, string> {
  const out: Record<string, string> = {};
  const row = (label: string, make: () => unknown) => {
    try {
      out[label] = String(make());
    } catch (error) {
      out[label] = `throws ${(error as Error).message}`;
    }
  };
  for (const [label, make] of Object.entries(VALUES)) {
    row(`${label} | -1`, () => inspect(make(), { depth: -1 }));
    row(`${label} | 0`, () => inspect({ v: make() }, { depth: 0 }));
    row(`${label} | 3`, () => inspect(make(), { depth: 3 }));
  }
  for (const [label, run] of Object.entries(PROGRAMS)) row(label, run);
  return out;
}

describe('public inspect', () => {
  it('prints main’s text on every row', () => {
    const got = rows();
    if (process.env.INSPECT_ROWS_WRITE) writeFileSync(PINS, `${JSON.stringify(got, null, 2)}\n`);
    expect(got).toEqual(JSON.parse(readFileSync(PINS, 'utf8')));
  });
});
