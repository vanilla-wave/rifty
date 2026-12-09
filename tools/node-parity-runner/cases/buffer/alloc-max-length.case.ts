import type { ParityCase } from '../../src/types.ts';

/**
 * The allocation calls at and past `kMaxLength` (2^53 - 1): past it Node's `ERR_OUT_OF_RANGE`; at it,
 * and at 2^50, a size no host gives: `alloc` V8's `RangeError`, the `createUnsafeBuffer` paths
 * (`allocUnsafe*`, a filled `alloc`, `concat`) Node's `ERR_MEMORY_ALLOCATION_FAILED`. (`SlowBuffer` is
 * `allocUnsafeSlow` here; Node's call also warns, DEP0030: compat buffer.md.)
 * A host whose engine refuses the length itself (Chromium's V8 sandbox past 2^35 - 1) answers as Node.
 */
const c: ParityCase = {
  code: `
    const { Buffer, kMaxLength } = require('node:buffer');
    const out = (f) => {
      try { return 'length ' + f().length; }
      catch (e) { return 'threw ' + e.name + ' ' + e.code + ' ' + JSON.stringify(e.message) + ' [' + Object.keys(e) + ']'; }
    };
    const one = Buffer.from('a');
    const CALLS = {
      alloc: (n) => Buffer.alloc(n),
      'alloc 0': (n) => Buffer.alloc(n, 0),
      'alloc 1': (n) => Buffer.alloc(n, 1),
      'alloc ab': (n) => Buffer.alloc(n, 'ab'),
      allocUnsafe: (n) => Buffer.allocUnsafe(n),
      allocUnsafeSlow: (n) => Buffer.allocUnsafeSlow(n),
      concat: (n) => Buffer.concat([one], n),
    };
    for (const n of [kMaxLength + 1, 2 ** 64, Infinity, kMaxLength, 2 ** 50, 2 ** 48 + 0.5])
      for (const [name, f] of Object.entries(CALLS)) console.log(name, n, out(() => f(n)));
  `,
};

export default c;
