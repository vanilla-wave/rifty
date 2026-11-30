import { Buffer } from '@riftydev/io';
import { describe, expect, it } from 'vitest';
import { formatArgs, inspect } from './inspect.ts';
import { formatNodeEvalPrintValue } from './node-eval-print.ts';

describe('inspect', () => {
  it('formats primitives', () => {
    expect(inspect(undefined)).toBe('undefined');
    expect(inspect(null)).toBe('null');
    expect(inspect(42)).toBe('42');
    expect(inspect(true)).toBe('true');
    expect(inspect('hi')).toBe("'hi'");
    // Node renders bigints with a trailing `n` at every depth.
    expect(inspect(3n)).toBe('3n');
    expect(inspect({ a: 3n })).toBe('{ a: 3n }');
    expect(inspect([1n, 2n])).toBe('[ 1n, 2n ]');
  });

  it('formats negative zero as Node does (`-0`, also nested)', () => {
    // Node v24.16.0: `node -e "console.log(-0, [-0], {z: -0})"` → `-0 [ -0 ] { z: -0 }`
    expect(formatArgs([-0, [-0], { z: -0 }])).toBe('-0 [ -0 ] { z: -0 }');
    expect(inspect(0)).toBe('0');
  });

  it('formats arrays', () => {
    expect(inspect([1, 2, 3])).toBe('[ 1, 2, 3 ]');
  });

  it('formats objects', () => {
    expect(inspect({ a: 1, b: 'two' })).toBe("{ a: 1, b: 'two' }");
  });

  it('labels circular refs with Node reference ids', () => {
    const o: Record<string, unknown> = { name: 'root' };
    o.self = o;
    expect(inspect(o)).toBe("<ref *1> { name: 'root', self: [Circular *1] }");
  });

  it('formatArgs passes strings through verbatim', () => {
    expect(formatArgs(['hello', 1, { a: 1 }])).toBe('hello 1 { a: 1 }');
  });

  it('formats functions with name', () => {
    function foo() {}
    expect(inspect(foo)).toBe('[Function: foo]');
  });

  it('reads an accessor `name` (PR #482 review round 3, S5)', () => {
    class A {
      static get name() {
        return 'dyn';
      }
      readonly field = 1;
    }
    // Node: `[class dyn]` (runtime-js/inspect-default-format-gaps).
    expect(inspect(A)).toBe('[Function: dyn]');
  });

  it('past depth: own keys name a value of any type, the rest prints by type as before', () => {
    const at = (value: unknown) => inspect(value, { depth: -1 });
    const keyed = <T extends object>(value: T): T => Object.assign(value, { k: 1 });
    expect(at(keyed(function app() {}))).toBe('[Function]');
    expect(at(keyed(Promise.resolve()))).toBe('[Promise]');
    expect(at(keyed(new Date(Number.NaN)))).toBe('[Date]');
    expect(at(keyed(new Error('m')))).toBe('[Error]');
    expect(at(new Uint8Array(1))).toBe('[Uint8Array]');
    expect(at(function app() {})).toBe('[Function: app]');
    expect(at(keyed(/x/))).toBe('/x/');
    expect(at(Buffer.from('ab'))).toBe('<Buffer 61 62>');
    expect(at([1])).toBe('[Array]');
    // No constructor on its chain (a vm context's array): by type.
    expect(at(Object.setPrototypeOf([1], null))).toBe('[Array]');
    expect(at(new Map())).toBe('[Map]');
    expect(at({})).toBe('{}');
    // Main's print where rifty's whole print is not Node's.
    for (const v of [new Number(5), new String('ab'), new WeakMap(), Math, Object.create(null)])
      expect(at(v)).toBe('[Object]');
  });

  it('a null-prototype object prints as before (runtime-js/inspect-null-prototype-prefix)', () => {
    expect(inspect(Object.assign(Object.create(null), { FOO: 'bar' }))).toBe("{ FOO: 'bar' }");
  });

  it('formats Error with stack', () => {
    const err = new Error('boom');
    const out = inspect(err);
    expect(out).toContain('Error');
    expect(out).toContain('boom');
  });

  it('prints a rejected eval Error with only the canonical user frame', async () => {
    const error = new Error('print-nope');
    error.stack =
      'Error: print-nope\n    at eval ([eval]:1:16)\n    at /project/runtime-js/loader.ts:1:1';
    const originalStack = error.stack;

    await expect(formatNodeEvalPrintValue(Promise.reject(error))).resolves.toBe(
      'Promise {\n  <rejected> Error: print-nope\n      at [eval]:1:16\n}',
    );
    expect(error.stack).toBe(originalStack);
  });

  it('does not consult a guest-mutated Promise.resolve while inspecting', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(Promise, 'resolve');
    if (descriptor === undefined) throw new Error('Promise.resolve descriptor missing');
    const resolve = Promise.resolve.bind(Promise);
    let calls = 0;
    Object.defineProperty(Promise, 'resolve', {
      ...descriptor,
      value: (value: unknown) => {
        calls += 1;
        return resolve(value);
      },
    });

    let pendingOutput: Promise<string>;
    let interceptedCalls: number;
    try {
      pendingOutput = formatNodeEvalPrintValue(new Promise(() => {}));
      interceptedCalls = calls;
    } finally {
      Object.defineProperty(Promise, 'resolve', descriptor);
    }
    const output = await pendingOutput;
    expect(output).toBe('Promise { <pending> }');
    expect(interceptedCalls).toBe(0);
  });
});
