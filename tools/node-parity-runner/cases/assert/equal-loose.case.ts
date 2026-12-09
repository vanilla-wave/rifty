import type { ParityCase } from '../../src/types.ts';

/** `assert.equal`/`notEqual` (legacy mode): loose `==`, two `NaN`s equal. */
const c: ParityCase = {
  code: `
    const assert = require('node:assert');
    const v = (f) => { try { f(); return 'pass'; } catch (e) { return e.code || e.name; } };
    const pairs = [[1, '1'], [0, ''], [null, undefined], [NaN, NaN], [NaN, 'NaN'], [0, -0], [{}, {}], ['a', 'b'], [1n, 1], [[1], '1']];
    for (const [a, b] of pairs) console.log(String(a), typeof a, String(b), typeof b, v(() => assert.equal(a, b)), v(() => assert.notEqual(a, b)), v(() => assert.strict.equal(a, b)));
  `,
};

export default c;
