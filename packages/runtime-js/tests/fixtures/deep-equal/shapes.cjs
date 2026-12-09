// The shapes table of deep equality (backlog runtime-js/deep-equal-internal-state): one line per
// row, `label loose strict isDeepStrictEqual partial`; each verdict `T`/`F`, or a throw's
// code/name. Every row builds fresh values. Lanes: parity case `assert/deep-equal-shapes`,
// isolate-host `deep-equal.test.ts`, browser-unit `deep-equal.spec.ts` — each against live Node.
'use strict';
const assert = require('assert');
const util = require('util');

const verdict = (fn) => {
  try {
    return fn() === false ? 'F' : 'T';
  } catch (e) {
    return e && e.code === 'ERR_ASSERTION' ? 'F' : `THROW:${(e && (e.code || e.name)) || e}`;
  }
};
const passes = (method) => (a, b) => assert[method](a, b);

const sym = Symbol('s');
const getterObj = (v, log) =>
  Object.defineProperty({}, 'g', { enumerable: true, get: () => (log.push(v), v) });
const sparse = () => {
  const a = [1];
  a[2] = 3;
  return a;
};
const withKey = (o, k = 'x', v = 1) => Object.assign(o, { [k]: v });
const cyc = (v) => {
  const o = { v };
  o.self = o;
  return o;
};
const errWith = (msg, props) => Object.assign(new Error(msg), props);
const errCause = (cause) => new Error('m', { cause });
const errNoCause = () => new Error('m');
class A {
  constructor() {
    this.a = 1;
  }
}
class B {
  constructor() {
    this.a = 1;
  }
}
class MyMap extends Map {}
class TaggedMap extends Map {
  get [Symbol.toStringTag]() {
    return 'Tagged';
  }
}
const fakeDate = () => ({ [Symbol.toStringTag]: 'Date' });
const sab = (n) => (typeof SharedArrayBuffer === 'function' ? new SharedArrayBuffer(n) : null);
// rifty lists own string keys of arrays and typed arrays up to this length (bindings.ts
// `KEY_LIST_BOUND`, deep-equal.test.ts holds them equal); longer ones: `declared.cjs`.
const BOUND = 4096;
const u8Of = (n) => new Uint8Array(n).fill(7);
const arrOf = (n) => new Array(n).fill(7);
const detached = (bytes) => {
  const v = new Uint8Array(bytes);
  v.buffer.transfer();
  return v;
};
const detachedView = () => {
  const b = new ArrayBuffer(2);
  const v = new DataView(b);
  b.transfer();
  return v;
};

const ROWS = [
  // primitives, NaN, -0, loose vs strict
  ['num-same', () => [1, 1]],
  ['num-str', () => [1, '1']],
  ['nan', () => [NaN, NaN]],
  ['zero-negzero', () => [0, -0]],
  ['obj-negzero', () => [{ a: 0 }, { a: -0 }]],
  ['null-undef', () => [null, undefined]],
  ['arr-num-str', () => [[1], ['1']]],
  ['obj-null-undef', () => [{ a: null }, { a: undefined }]],
  ['bigint-num', () => [1n, 1]],
  // boxed primitives
  ['number-box-diff', () => [new Number(1), new Number(2)]],
  ['number-box-same', () => [new Number(1), new Number(1)]],
  ['number-box-nan', () => [new Number(NaN), new Number(NaN)]],
  ['number-box-negzero', () => [new Number(0), new Number(-0)]],
  ['number-box-prim', () => [new Number(1), 1]],
  ['string-box-diff', () => [new String('a'), new String('b')]],
  ['string-box-same', () => [new String('ab'), new String('ab')]],
  ['boolean-box-diff', () => [new Boolean(true), new Boolean(false)]],
  ['boolean-box-same', () => [new Boolean(false), new Boolean(false)]],
  ['bigint-box-diff', () => [Object(1n), Object(2n)]],
  ['symbol-box-diff', () => [Object(Symbol('a')), Object(Symbol('a'))]],
  ['symbol-box-same', () => [Object(sym), Object(sym)]],
  ['number-box-extra-key', () => [withKey(new Number(1)), new Number(1)]],
  ['number-vs-string-box', () => [new Number(1), new String('1')]],
  ['box-vs-object', () => [new Number(1), {}]],
  // errors
  ['error-message', () => [new Error('a'), new Error('b')]],
  ['error-same', () => [new Error('a'), new Error('a')]],
  ['error-name', () => [new Error('a'), new TypeError('a')]],
  ['error-name-prop', () => [errWith('a', {}), Object.defineProperty(new Error('a'), 'name', { value: 'X' })]],
  ['error-cause-diff', () => [errCause(1), errCause(2)]],
  ['error-cause-same', () => [errCause({ a: 1 }), errCause({ a: 1 })]],
  ['error-cause-missing', () => [errCause(undefined), errNoCause()]],
  ['error-aggregate', () => [new AggregateError([1], 'm'), new AggregateError([2], 'm')]],
  ['error-aggregate-same', () => [new AggregateError([new Error('x')], 'm'), new AggregateError([new Error('x')], 'm')]],
  ['error-own-prop', () => [errWith('a', { code: 'A' }), errWith('a', { code: 'B' })]],
  ['error-vs-object', () => [new Error('a'), { message: 'a', name: 'Error' }]],
  ['object-vs-error', () => [{ message: 'a', name: 'Error' }, new Error('a')]],
  ['error-proto-object', () => [Object.create(Error.prototype), Object.create(Error.prototype)]],
  ['error-stack-ignored', () => [new Error('a'), Object.assign(new Error('a'), {}).constructor('a')]],
  // URL
  ['url-diff', () => [new URL('http://a/'), new URL('http://b/')]],
  ['url-path-diff', () => [new URL('http://x/a'), new URL('http://x/b')]],
  ['url-same', () => [new URL('http://x/a?b#c'), new URL('http://x/a?b#c')]],
  ['url-nested', () => [{ u: new URL('http://x/a') }, { u: new URL('http://x/b') }]],
  ['url-vs-object', () => [new URL('http://x/'), { href: 'http://x/', protocol: 'http:' }]],
  ['url-like-objects', () => [{ href: 'http://a/', protocol: 'http:' }, { href: 'http://b/', protocol: 'http:' }]],
  ['url-extra-key', () => [withKey(new URL('http://x/')), new URL('http://x/')]],
  ['url-search-params', () => [new URLSearchParams('a=1'), new URLSearchParams('a=2')]],
  // Blob (Node's class: state in own symbol keys)
  ['blob-size', () => [new Blob(['a']), new Blob(['bb'])]],
  ['blob-type', () => [new Blob(['a'], { type: 'text/plain' }), new Blob(['a'])]],
  ['blob-same-size', () => [new Blob(['a']), new Blob(['b'])]],
  // Date / RegExp / Map / Set / arrays with extra own keys
  ['date-diff', () => [new Date(0), new Date(1)]],
  ['date-same', () => [new Date(5), new Date(5)]],
  ['date-invalid', () => [new Date(NaN), new Date(NaN)]],
  ['date-extra-key', () => [withKey(new Date(0)), new Date(0)]],
  ['date-vs-object', () => [new Date(0), {}]],
  ['date-fake-tag', () => [fakeDate(), fakeDate()]],
  ['regexp-diff', () => [/a/g, /a/i]],
  ['regexp-same', () => [/a/g, /a/g]],
  ['regexp-lastindex', () => [Object.assign(/a/g, { lastIndex: 1 }), /a/g]],
  ['regexp-extra-key', () => [withKey(/a/), /a/]],
  ['map-extra-key', () => [withKey(new Map([[1, 2]])), new Map([[1, 2]])]],
  ['set-extra-key', () => [withKey(new Set([1])), new Set([1])]],
  ['array-extra-key', () => [withKey([1, 2]), [1, 2]]],
  ['array-extra-key-both', () => [withKey([1], 'x', 1), withKey([1], 'x', 2)]],
  ['map-subclass', () => [new MyMap([[1, 2]]), new Map([[1, 2]])]],
  ['map-tagged', () => [new TaggedMap([[1, 2]]), new TaggedMap([[1, 3]])]],
  ['map-vs-object', () => [new Map(), {}]],
  ['set-vs-array', () => [new Set([1]), [1]]],
  // sparse vs undefined
  ['sparse-vs-undefined', () => [[, 1], [undefined, 1]]],
  ['undefined-vs-sparse', () => [[undefined, 1], [, 1]]],
  ['sparse-same', () => [sparse(), sparse()]],
  ['sparse-holes', () => [[1, , 3], [1, , 3]]],
  ['array-length', () => [[1, 2], [1, 2, 3]]],
  ['array-null-undefined', () => [[null], [undefined]]],
  // symbol keys
  ['symbol-key-diff', () => [{ [sym]: 1 }, { [sym]: 2 }]],
  ['symbol-key-missing', () => [{ [sym]: 1 }, {}]],
  ['symbol-key-nonenum', () => [Object.defineProperty({}, sym, { value: 1 }), {}]],
  ['symbol-key-array', () => [Object.assign([1], { [sym]: 1 }), [1]]],
  // prototypes / null prototype
  ['null-proto-vs-object', () => [Object.create(null), {}]],
  ['null-proto-both', () => [Object.assign(Object.create(null), { a: 1 }), Object.assign(Object.create(null), { a: 1 })]],
  ['class-diff', () => [new A(), new B()]],
  ['class-same', () => [new A(), new A()]],
  ['class-vs-object', () => [new A(), { a: 1 }]],
  ['own-constructor', () => [{ constructor: A, a: 1 }, { constructor: A, a: 1 }]],
  ['proto-diff-own-ctor', () => [Object.assign(Object.create({}), { constructor: 1 }), Object.assign(Object.create({}), { constructor: 1 })]],
  ['array-vs-object', () => [[], {}]],
  ['arguments-vs-array', () => [(function () { return arguments; })(1), [1]]],
  // typed arrays, buffers, views
  ['u8-diff', () => [new Uint8Array([1]), new Uint8Array([2])]],
  ['u8-same', () => [new Uint8Array([1, 2]), new Uint8Array([1, 2])]],
  ['u8-vs-i8', () => [new Uint8Array([1]), new Int8Array([1])]],
  ['u8-vs-u8c', () => [new Uint8Array([1]), new Uint8ClampedArray([1])]],
  ['u16-vs-u8-bytes', () => [new Uint16Array([1]), new Uint8Array([1, 0])]],
  ['f64-negzero', () => [new Float64Array([0]), new Float64Array([-0])]],
  ['f64-nan', () => [new Float64Array([NaN]), new Float64Array([NaN])]],
  ['f32-negzero', () => [new Float32Array([-0]), new Float32Array([0])]],
  ['bigint64-diff', () => [new BigInt64Array([1n]), new BigInt64Array([2n])]],
  ['u8-extra-key', () => [withKey(new Uint8Array([1])), new Uint8Array([1])]],
  ['u8-offset-view', () => [new Uint8Array([9, 1, 2]).subarray(1), new Uint8Array([1, 2])]],
  ['buffer-vs-u8', () => [Buffer.from([1]), new Uint8Array([1])]],
  ['buffer-diff', () => [Buffer.from('a'), Buffer.from('b')]],
  ['buffer-same', () => [Buffer.from('ab'), Buffer.from('ab')]],
  ['arraybuffer-diff', () => [new Uint8Array([1]).buffer, new Uint8Array([2]).buffer]],
  ['arraybuffer-same', () => [new Uint8Array([1]).buffer, new Uint8Array([1]).buffer]],
  ['arraybuffer-length', () => [new ArrayBuffer(1), new ArrayBuffer(2)]],
  ['arraybuffer-vs-sab', () => [new ArrayBuffer(1), sab(1)]],
  ['sab-same', () => [sab(2), sab(2)]],
  ['dataview-diff', () => [new DataView(new Uint8Array([1]).buffer), new DataView(new Uint8Array([2]).buffer)]],
  ['dataview-same', () => [new DataView(new ArrayBuffer(2)), new DataView(new ArrayBuffer(2))]],
  ['dataview-vs-u8', () => [new DataView(new ArrayBuffer(1)), new Uint8Array(1)]],
  // detached views (`transfer()`): no bytes
  ['detached-both', () => [detached([1]), detached([2])]],
  ['detached-vs-empty', () => [detached([1]), new Uint8Array(0)]],
  ['empty-vs-detached', () => [new Uint8Array(0), detached([1])]],
  ['detached-vs-u8', () => [detached([1]), new Uint8Array([1])]],
  ['detached-arraybuffer', () => [detached([1]).buffer, new ArrayBuffer(0)]],
  ['detached-dataview', () => [detachedView(), detachedView()]],
  // long arrays and typed arrays at the key-list bound: extra own keys seen
  ['u8-extra-key-below-bound', () => [withKey(u8Of(BOUND - 1)), u8Of(BOUND - 1)]],
  ['u8-extra-key-at-bound', () => [withKey(u8Of(BOUND)), u8Of(BOUND)]],
  ['array-extra-key-below-bound', () => [withKey(arrOf(BOUND - 1)), arrOf(BOUND - 1)]],
  ['array-extra-key-at-bound', () => [withKey(arrOf(BOUND)), arrOf(BOUND)]],
  ['u8-symbol-key-above-bound', () => [withKey(u8Of(BOUND + 1), sym), u8Of(BOUND + 1)]],
  ['array-symbol-key-above-bound', () => [withKey(arrOf(BOUND + 1), sym), arrOf(BOUND + 1)]],
  ['u8-symbol-key-diff-above-bound', () => [withKey(u8Of(BOUND + 1), sym, 1), withKey(u8Of(BOUND + 1), sym, 2)]],
  ['u8-diff-above-bound', () => [u8Of(BOUND + 1), Object.assign(u8Of(BOUND + 1), { [BOUND]: 1 })]],
  ['array-elem-above-bound', () => [arrOf(BOUND + 1), Object.assign(arrOf(BOUND + 1), { [BOUND]: undefined })]],
  ['array-hole-vs-undefined-above-bound', () => {
    const a = arrOf(BOUND + 1);
    delete a[3];
    const b = arrOf(BOUND + 1);
    b[3] = undefined;
    return [a, b];
  }],
  // circular structures
  ['cycle-same', () => [cyc(1), cyc(1)]],
  ['cycle-diff', () => [cyc(1), cyc(2)]],
  ['cycle-shape', () => {
    const a = { x: {} };
    a.x.y = a;
    const b = { x: {} };
    b.x.y = b.x;
    return [a, b];
  }],
  ['cycle-array', () => {
    const a = [1];
    a.push(a);
    const b = [1];
    b.push(b);
    return [a, b];
  }],
  ['cycle-map', () => {
    const a = new Map();
    a.set('m', a);
    const b = new Map();
    b.set('m', b);
    return [a, b];
  }],
  // Map / Set with object keys, loose primitive keys
  ['map-object-keys', () => [new Map([[{ a: 1 }, 1]]), new Map([[{ a: 1 }, 1]])]],
  ['map-object-keys-diff', () => [new Map([[{ a: 1 }, 1]]), new Map([[{ a: 2 }, 1]])]],
  ['map-object-keys-swap', () => [new Map([[{ a: 1 }, 'x'], [{ a: 2 }, 'y']]), new Map([[{ a: 2 }, 'x'], [{ a: 1 }, 'y']])]],
  ['map-loose-prim-key', () => [new Map([[1, 'a']]), new Map([['1', 'a']])]],
  ['map-order', () => [new Map([[1, 1], [2, 2]]), new Map([[2, 2], [1, 1]])]],
  ['map-value-diff', () => [new Map([[1, 1]]), new Map([[1, 2]])]],
  ['set-object-values', () => [new Set([{ a: 1 }, { b: 2 }]), new Set([{ b: 2 }, { a: 1 }])]],
  ['set-object-values-diff', () => [new Set([{ a: 1 }, { b: 2 }]), new Set([{ b: 2 }, { a: 2 }])]],
  ['set-loose-prim', () => [new Set([1]), new Set(['1'])]],
  ['set-many-objects', () => [new Set([[1], [2], [3], [4]]), new Set([[4], [3], [2], [1]])]],
  ['set-dup-objects', () => [new Set([{}, {}, { a: 1 }]), new Set([{}, { a: 1 }, { a: 1 }])]],
  ['set-null-undefined-loose', () => [new Set([null]), new Set([undefined])]],
  // WeakMap / WeakSet / Promise identity
  ['weakmap-diff', () => [new WeakMap(), new WeakMap()]],
  ['weakset-diff', () => [new WeakSet(), new WeakSet()]],
  ['promise-diff', () => [Promise.resolve(1), Promise.resolve(1)]],
  ['promise-same', () => {
    const p = Promise.resolve(1);
    return [p, p];
  }],
  ['weakmap-same-in-object', () => {
    const w = new WeakMap();
    return [{ w }, { w }];
  }],
  // getters
  ['getter-vs-value', () => [getterObj(1, []), { g: 1 }]],
  ['value-vs-getter', () => [{ g: 1 }, getterObj(2, [])]],
  ['getter-calls', () => {
    const log = [];
    const pair = [getterObj(1, log), getterObj(1, log)];
    pair.log = log;
    return pair;
  }],
  ['nonenum-diff', () => [Object.defineProperty({}, 'h', { value: 1 }), Object.defineProperty({}, 'h', { value: 2 })]],
  ['key-order', () => [{ a: 1, b: 2 }, { b: 2, a: 1 }]],
  // functions
  ['function-diff', () => [function f() {}, function f() {}]],
  ['function-in-object', () => [{ f() {} }, { f() {} }]],
];

for (const [label, make] of ROWS) {
  const cols = [
    verdict(() => passes('deepEqual')(...make())),
    verdict(() => passes('deepStrictEqual')(...make())),
    verdict(() => util.isDeepStrictEqual(...make())),
    verdict(() => passes('partialDeepStrictEqual')(...make())),
  ];
  const pair = make();
  if (pair.log) {
    util.isDeepStrictEqual(pair[0], pair[1]);
    cols.push(`calls=${pair.log.join('')}`);
  }
  console.log(label, cols.join(' '));
}

// notDeep*: the negation of the same comparison.
console.log('not-loose', verdict(() => assert.notDeepEqual(new Number(1), new Number(2))), verdict(() => assert.notDeepEqual(1, '1')));
console.log('not-strict', verdict(() => assert.notDeepStrictEqual(new URL('http://a/'), new URL('http://b/'))), verdict(() => assert.notDeepStrictEqual([1], [1])));
console.log('strict-module', verdict(() => assert.strict.deepEqual(new Error('a'), new Error('b'))), verdict(() => assert.strict.notDeepEqual({ a: 1 }, { a: '1' })));
// util.isDeepStrictEqual's third argument (skipPrototype)
console.log('skip-prototype', util.isDeepStrictEqual(new A(), new B(), true), util.isDeepStrictEqual(Object.create(null), {}, true), util.isDeepStrictEqual(new A(), { a: 2 }, true));
// a getter that throws propagates (Node: no try/catch around the comparison)
console.log('getter-throws', verdict(() => util.isDeepStrictEqual(Object.defineProperty({}, 'g', { enumerable: true, get() { throw new RangeError('g'); } }), { g: 1 })));
// partial: subsets
console.log('partial', [
  [{ a: 1, b: 2 }, { a: 1 }],
  [[1, 2, 3], [1, 3]],
  [[1, 2, 3], [3, 1]],
  [new Set([1, 2]), new Set([2])],
  [new Map([[1, 2], [3, 4]]), new Map([[3, 4]])],
  [new Error('a'), new Error('')],
  [new Uint8Array([1, 2, 3]), new Uint8Array([1, 3])],
  [{ a: [1, { b: 2, c: 3 }] }, { a: [{ c: 3 }] }],
].map(([a, b]) => verdict(() => assert.partialDeepStrictEqual(a, b))).join(''));
