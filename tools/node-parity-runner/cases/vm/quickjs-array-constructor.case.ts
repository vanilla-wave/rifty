import type { ParityCase } from '../../src/types.ts';

/**
 * A context array's `constructor` is the context's `Array`, not the host's: Node's deep equality
 * (ADR-0593) checks it first, so a context array is not deep-equal to a host one, two of one
 * context are. Not here, declared: `.map` of a context array gives a host array
 * (`backlog/runtime-js/vm-membrane-array-host-constructor`).
 */
const c: ParityCase = {
  code: `const vm = require('vm');
const util = require('util');
const assert = require('assert');
const a = vm.runInNewContext('[1]');
console.log(a.constructor === Array, typeof a.constructor, a.constructor.name, Array.isArray(a));
console.log(util.isDeepStrictEqual(a, [1]), util.isDeepStrictEqual(a, [1], true));
try { assert.deepStrictEqual(a, [1]); console.log('passes'); } catch (e) { console.log(e.code); }
assert.deepEqual(a, [1]);
const ctx = vm.createContext();
const b = vm.runInContext('[1, [2]]', ctx);
const c = vm.runInContext('[1, [2]]', ctx);
console.log(util.isDeepStrictEqual(b, c), b.constructor === c.constructor, b[1].constructor === b.constructor);
console.log(util.isDeepStrictEqual(vm.runInNewContext('[1]'), vm.runInNewContext('[1]')));
const own = vm.runInNewContext('[1]');
own.constructor = 1;
console.log(own.constructor, Object.keys(own).join());
console.log(JSON.stringify(vm.runInNewContext('[1, 2]').map((x) => x * 2)), vm.runInNewContext('[3, 1]').slice().sort().join());
`,
};

export default c;
