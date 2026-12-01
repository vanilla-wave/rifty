/**
 * A typed array longer than the dense limit (2^16 elements) is never asked for its string keys: V8
 * lists them only with one string per index. Enumerators are counted from before `inspect.ts` loads
 * (its load-time captures included); what no counter sees is held by `inspect-typed-array-cost.test.ts`.
 */
import { inspect as nodeInspect } from 'node:util';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const spy = vi.hoisted(() => {
  const state = {
    watched: new Set<unknown>(),
    calls: [] as string[],
    restore: [] as (() => void)[],
  };
  const wrap = (holder: object, name: string) => {
    const bag = holder as Record<string, (...args: unknown[]) => unknown>;
    const real = bag[name] as (...args: unknown[]) => unknown;
    bag[name] = function (this: unknown, ...args: unknown[]) {
      if (args.some((a) => state.watched.has(a))) state.calls.push(name);
      return Reflect.apply(real, this, args);
    };
    state.restore.push(() => {
      bag[name] = real;
    });
  };
  for (const name of [
    'keys',
    'values',
    'entries',
    'getOwnPropertyNames',
    'getOwnPropertyDescriptors',
    'assign',
  ])
    wrap(Object, name);
  wrap(Reflect, 'ownKeys');
  wrap(JSON, 'stringify');
  return state;
});

const { Buffer } = await import('@riftydev/io');
const { inspect, formatArgs } = await import('./inspect.ts');

afterAll(() => {
  for (const restore of spy.restore) restore();
});
beforeEach(() => {
  spy.watched.clear();
  spy.calls.length = 0;
});

const LIMIT = 2 ** 16;
const watch = <T>(value: T): T => {
  spy.watched.add(value);
  return value;
};

type Kind = readonly [name: string, zero: string, make: (length: number) => ArrayBufferView];
const globals = globalThis as unknown as Record<string, new (length: number) => ArrayBufferView>;
const KINDS: Kind[] = [
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array',
]
  .filter((name) => name in globals)
  .map((name) => [
    name,
    name.startsWith('Big') ? '0n' : '0',
    (length) => new (globals[name] as new (length: number) => ArrayBufferView)(length),
  ]);

/** rifty's declared line of a typed array (`backlog/runtime-js/util-surface-completions`). */
const declaredLine = (name: string, zero: string, count: number): string =>
  `${name} { ${Array.from({ length: 30 }, (_, i) => `${i}: ${zero}`).join(', ')}, ... ${count - 30} more keys }`;

const bufferLine = (length: number): string => nodeInspect(globalThis.Buffer.alloc(length));

describe('longer than the limit: no string key is read', () => {
  it.each(KINDS)('%s: every position', (name, zero, make) => {
    for (const length of [LIMIT + 1, 2 ** 20]) {
      const value = watch(make(length));
      const line = declaredLine(name, zero, length);
      expect(inspect(value)).toBe(line);
      expect(inspect({ v: value })).toBe(`{ v: ${line} }`);
      expect(inspect([value])).toBe(`[ ${line} ]`);
      expect(inspect(new Map([['k', value]]))).toBe(`Map(1) { 'k' => ${line} }`);
      expect(inspect(new Map([[value, 1]]))).toBe(`Map(1) { ${line} => 1 }`);
      expect(inspect(new Set([value]))).toBe(`Set(1) { ${line} }`);
      expect(inspect({ a: { b: value } })).toBe(`{ a: { b: ${line} } }`);
      expect(inspect(value, { customInspect: false, getters: true })).toBe(line);
      expect(formatArgs([value])).toBe(line);
      expect(spy.calls).toEqual([]);
    }
  });

  it('Buffer: every position, Node’s hex', () => {
    for (const length of [LIMIT + 1, 2 ** 20]) {
      const value = watch(Buffer.alloc(length));
      const line = bufferLine(length);
      expect(inspect(value)).toBe(line);
      expect(inspect({ v: value })).toBe(`{ v: ${line} }`);
      expect(inspect([value])).toBe(`[ ${line} ]`);
      expect(inspect(new Map([['k', value]]))).toBe(`Map(1) { 'k' => ${line} }`);
      expect(inspect({ a: { b: value } })).toBe(`{ a: { b: ${line} } }`);
      expect(inspect(value, { customInspect: false })).toBe(line);
      expect(formatArgs([value])).toBe(line);
    }
    expect(spy.calls).toEqual([]);
  });

  it('another realm’s, a subclass’s, and one whose own or inherited `length` lies', () => {
    class Sub extends Uint8Array {
      override get length(): never {
        throw new Error('length read');
      }
    }
    const lying = Object.defineProperty(new Uint8Array(LIMIT + 1), 'length', { value: 2 });
    const buffer = Object.defineProperty(Buffer.alloc(LIMIT + 1), 'length', { value: 2 });
    const foreign = runInNewContext(`new Uint8Array(${LIMIT + 1})`) as Uint8Array;
    for (const value of [new Sub(LIMIT + 1), lying, foreign]) {
      const name = value instanceof Sub ? 'Sub' : 'Uint8Array';
      expect(inspect(watch(value))).toBe(declaredLine(name, '0', LIMIT + 1));
    }
    expect(inspect(watch(buffer))).toBe('<Buffer 00 00>');
    expect(spy.calls).toEqual([]);
  });

  it('a guest’s replaced `%TypedArray%.prototype` `length` and `@@toStringTag` change nothing', () => {
    const proto = Object.getPrototypeOf(Uint8Array.prototype) as object;
    const saved = [Symbol.toStringTag, 'length'].map(
      (key) => [key, Object.getOwnPropertyDescriptor(proto, key) as PropertyDescriptor] as const,
    );
    const value = watch(new Uint8Array(LIMIT + 1));
    let text = '';
    try {
      for (const [key] of saved)
        Object.defineProperty(proto, key, { configurable: true, get: () => undefined });
      text = inspect(value);
    } finally {
      for (const [key, d] of saved) Object.defineProperty(proto, key, d);
    }
    expect(text).toBe(declaredLine('Uint8Array', '0', LIMIT + 1));
    expect(spy.calls).toEqual([]);
  });

  // Declared: compat process.md / isolate-host.md, `backlog/runtime-js/inspect-long-typed-array-extra-keys`.
  it('declared: own extra string keys are not printed (Node prints them)', () => {
    const buffer = Object.assign(Buffer.alloc(LIMIT + 1), { foo: 1 });
    const array = Object.assign(new Uint8Array(LIMIT + 1), { foo: 1 });
    const host = Object.assign(globalThis.Buffer.alloc(LIMIT + 1), { foo: 1 });
    spy.calls.length = 0;
    expect(inspect(watch(buffer))).toBe(bufferLine(LIMIT + 1));
    expect(inspect(watch(array))).toBe(declaredLine('Uint8Array', '0', LIMIT + 1));
    expect(nodeInspect(host)).toBe(bufferLine(LIMIT + 1).replace(/>$/u, ', foo: 1>'));
  });
});

describe('at and below the limit: own extra keys print', () => {
  it.each([1, 3, 1000, LIMIT - 1, LIMIT])('a Buffer of %i: Node’s line', (length) => {
    for (const extras of [{ foo: 1 }, { foo: 1, bar: 'b' }])
      expect(inspect(Object.assign(Buffer.alloc(length), extras))).toBe(
        nodeInspect(Object.assign(globalThis.Buffer.alloc(length), extras)),
      );
  });

  it.each(KINDS)(
    '%s: rifty’s declared text, the extra key listed or counted',
    (name, zero, make) => {
      const short = Object.assign(make(2), { foo: 1 });
      expect(inspect(short)).toBe(`${name} { 0: ${zero}, 1: ${zero}, foo: 1 }`);
      const at = Object.assign(make(LIMIT), { foo: 1 });
      expect(inspect(at)).toBe(declaredLine(name, zero, LIMIT + 1));
      expect(inspect(make(LIMIT))).toBe(declaredLine(name, zero, LIMIT));
    },
  );
});

describe('what is no long typed array prints what it printed', () => {
  const resizable = (length: number, max: number): ArrayBuffer =>
    Reflect.construct(ArrayBuffer, [length, { maxByteLength: max }]) as ArrayBuffer;
  const resize = (buffer: ArrayBuffer, length: number): void =>
    (buffer as unknown as { resize(n: number): void }).resize(length);

  it('DataView, ArrayBuffer, SharedArrayBuffer of 2^20 bytes', () => {
    expect(inspect(new DataView(new ArrayBuffer(2 ** 20)))).toBe('DataView {}');
    expect(inspect(new ArrayBuffer(2 ** 20))).toBe('ArrayBuffer {}');
    expect(inspect(new SharedArrayBuffer(2 ** 20))).toBe('SharedArrayBuffer {}');
    const view = Object.assign(new DataView(new ArrayBuffer(2 ** 20)), { foo: 1 });
    expect(inspect({ view })).toBe('{ view: DataView { foo: 1 } }');
  });

  it('a Proxy of a typed array: its traps run', () => {
    const traps: string[] = [];
    const proxy = new Proxy(new Uint8Array(LIMIT + 1), {
      ownKeys: (target) => {
        traps.push('ownKeys');
        return Reflect.ownKeys(target);
      },
    });
    expect(inspect(proxy)).toBe(declaredLine('Uint8Array', '0', LIMIT + 1));
    expect(traps).toEqual(['ownKeys']);
    expect(inspect(new Proxy(new Uint8Array(2), {}))).toBe('Uint8Array { 0: 0, 1: 0 }');
  });

  it('a detached and an out-of-bounds view have no length', () => {
    const detached = Object.assign(new Uint8Array(LIMIT + 1), { foo: 1 });
    structuredClone(detached.buffer, { transfer: [detached.buffer] });
    expect(inspect(detached)).toBe('Uint8Array { foo: 1 }');
    const buffer = resizable(LIMIT + 1, LIMIT + 1);
    const fixed = Object.assign(new Uint8Array(buffer, 0, LIMIT + 1), { foo: 1 });
    resize(buffer, 8);
    expect(inspect(fixed)).toBe('Uint8Array { foo: 1 }');
  });

  it('a length-tracking view: its length now', () => {
    const buffer = resizable(LIMIT, LIMIT + 1);
    const tracking = Object.assign(new Uint8Array(buffer), { foo: 1 });
    expect(inspect(tracking)).toBe(declaredLine('Uint8Array', '0', LIMIT + 1));
    resize(buffer, LIMIT + 1);
    watch(tracking);
    expect(inspect(tracking)).toBe(declaredLine('Uint8Array', '0', LIMIT + 1));
    expect(spy.calls).toEqual([]);
    resize(buffer, 2);
    expect(inspect(tracking)).toBe('Uint8Array { 0: 0, 1: 0, foo: 1 }');
  });

  it('a view of shared memory, as of any', () => {
    const shared = watch(new Uint8Array(new SharedArrayBuffer(LIMIT + 1)));
    expect(inspect(shared)).toBe(declaredLine('Uint8Array', '0', LIMIT + 1));
    expect(spy.calls).toEqual([]);
    expect(inspect(Object.assign(new Uint8Array(new SharedArrayBuffer(1)), { foo: 1 }))).toBe(
      'Uint8Array { 0: 0, foo: 1 }',
    );
  });
});

it('an object that only inherits from a Buffer prints what it printed', () => {
  const fake = Object.create(Buffer.prototype, {
    length: { value: 0 },
    foo: { value: 1, enumerable: true },
  });
  expect(inspect(fake)).toBe('<Buffer , foo: 1>');
});
