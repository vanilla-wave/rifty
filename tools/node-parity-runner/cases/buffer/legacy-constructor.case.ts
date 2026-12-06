import type { ParityCase } from '../../src/types.ts';

/**
 * `Buffer(...)` / `new Buffer(...)` (DEP0005 forms): every call shape's bytes, type and argument
 * error; `Buffer.from` / `Buffer.alloc` (what the constructor delegates to); the shape of `Buffer`
 * afterwards (`instanceof`, prototype, statics, species, `class X extends Buffer`). DEP0005 itself
 * is not compared here (`process.noDeprecation`): rifty never emits it (compat buffer.md). Not here:
 * a null-prototype value's `Received [Object: null prototype] {}` (rifty's inspect gives `[Object]`,
 * backlog runtime-js/inspect-null-prototype-prefix).
 */
const c: ParityCase = {
  code: `
    process.noDeprecation = true;
    const { Buffer } = require('node:buffer');
    const proto = Object.getPrototypeOf;
    const show = (v) => {
      if (!(v instanceof Uint8Array)) return typeof v;
      const kind = proto(v) === Buffer.prototype ? 'Buffer' : v.constructor.name;
      return kind + '(' + v.length + ') ' + Buffer.prototype.toString.call(v, 'hex');
    };
    const err = (e) => 'THROW ' + e.constructor.name + ' ' + e.code + ' ' + e.message;
    const big = { length: 5000 };
    for (let i = 0; i < 5000; i++) big[i] = i;
    const shapes = [
      ['str', ['x']], ['str-num', ['5']], ['str-hex', ['6162', 'hex']], ['str-latin1', ['ab', 'latin1']],
      ['str-enc-num', ['ab', 5]], ['str-enc-bad', ['ab', 'nope']], ['str-empty', ['']],
      ['num', [3]], ['num-enc', [3, 'utf8']], ['num-enc-obj', [3, {}]], ['num-zero', [0]], ['num-neg-zero', [-0]],
      ['num-neg', [-1]], ['num-frac', [2.5]], ['num-tiny-neg', [-1e-7]], ['num-nan', [NaN]], ['num-inf', [Infinity]],
      ['num-big', [2 ** 53]], ['num-big-neg', [-12345678901]], ['num-e21', [1e21]],
      ['arr', [[97, 98]]], ['arr-wrap', [[256, -1, 1.7, '3', null]]], ['arr-holes', [[1, , 3]]],
      ['ab', [new Uint8Array([1, 2, 3, 4]).buffer, 1, 2]], ['ab-offset-str', [new Uint8Array([1, 2, 3]).buffer, '1']],
      ['ab-oob', [new ArrayBuffer(2), 3]], ['buf', [Buffer.from('hi')]], ['u16', [new Uint16Array([0x101, 2])]],
      ['f64', [new Float64Array([1.5, 300])]], ['dataview', [new DataView(new ArrayBuffer(2))]],
      ['json', [{ type: 'Buffer', data: [1, 2] }]], ['json-not-array', [{ type: 'Buffer', data: 'ab' }]],
      ['arraylike', [{ length: 2, 0: 5, 1: 6 }]], ['arraylike-len-str', [{ length: '2', 0: 5 }]],
      ['arraylike-len-neg', [{ length: -1 }]], ['arraylike-big', [big]], ['buffer-prop', [{ buffer: new ArrayBuffer(4) }]],
      ['valueOf-str', [new String('vo')]], ['valueOf-hex', [new String('6162'), 'hex']],
      ['valueOf-obj', [{ valueOf: () => [7, 8] }]], ['valueOf-num', [{ valueOf: () => 4 }]],
      ['toPrim', [{ [Symbol.toPrimitive]: () => 'tp' }]], ['toPrim-hex', [{ [Symbol.toPrimitive]: (h) => h === 'string' ? '6364' : 'x' }, 'hex']],
      ['toPrim-num', [{ [Symbol.toPrimitive]: () => 5 }]],
      ['set', [new Set([1, 2])]], ['map', [new Map()]], ['generator', [(function* () { yield 1; })()]],
      ['undef', []], ['null', [null]], ['bool', [true]], ['sym', [Symbol('s')]], ['bigint', [1n]],
      ['fn', [() => 1]], ['fn-named', [function named() {}]], ['obj', [{}]],
      ['obj-anon-ctor', [{ constructor: {} }]], ['obj-class', [new (class Q {})()]],
    ];
    for (const [name, args] of shapes) {
      for (const mode of ['new', 'call', 'from']) {
        let out;
        try {
          const r = mode === 'new' ? new Buffer(...args) : mode === 'call' ? Buffer(...args) : Buffer.from(...args);
          out = show(r);
        } catch (e) { out = err(e); }
        console.log(name, mode, out);
      }
    }
    for (const size of [3, 1.5, -0, -1, NaN, Infinity, 2 ** 53, '3', "a'b", undefined, null, 1n, {}]) {
      try { console.log('alloc', String(size), show(Buffer.alloc(size, 1))); }
      catch (e) { console.log('alloc', typeof size === 'object' && size ? 'object' : String(size), err(e)); }
    }

    // The constructor reads Buffer.alloc / Buffer.from per call. Printed after the restore: rifty's
    // stdout path reads Buffer.from too (backlog runtime-js/post-guest-paths-use-replaceable-intrinsics).
    const { alloc, from } = Buffer;
    let patched;
    try {
      Buffer.alloc = (n) => 'patched-alloc:' + n;
      Buffer.from = (v, e) => 'patched-from:' + v + ':' + e;
      const primitive = new Buffer(2);
      patched = [Buffer(2), Buffer('x', 'hex'), typeof primitive, proto(primitive) === Buffer.prototype,
        primitive instanceof Uint8Array, ArrayBuffer.isView(primitive)];
    } catch (e) { patched = [err(e)]; }
    finally {
      // The in-process runner shares this realm's Buffer with later cases.
      Buffer.alloc = alloc;
      Buffer.from = from;
    }
    console.log('patched', ...patched);
    console.log('this-ignored', show(Buffer.call({}, 'ab')), show(Reflect.apply(Buffer, null, [2])));

    // Shape of Buffer afterwards.
    console.log('shape', typeof Buffer, Buffer.name, Buffer.length, proto(Buffer) === Uint8Array,
      proto(Buffer.prototype) === Uint8Array.prototype, Buffer.prototype.constructor === Buffer, Buffer.poolSize);
    console.log('own', Object.getOwnPropertyNames(Buffer).join());
    console.log('keys', Object.keys(Buffer).join());
    for (const k of ['prototype', 'poolSize', 'name', 'length', 'from', 'alloc', 'of']) {
      const d = Object.getOwnPropertyDescriptor(Buffer, k);
      console.log('desc', k, d.writable, d.enumerable, d.configurable);
    }
    const cd = Object.getOwnPropertyDescriptor(Buffer.prototype, 'constructor');
    console.log('desc constructor', cd.value === Buffer, cd.writable, cd.enumerable, cd.configurable);
    const species = Buffer[Symbol.species];
    console.log('species', typeof species, species === Buffer, species.prototype === Buffer.prototype, species.name);
    console.log('of', show(Buffer.of(1, 2, 300)), Buffer.of.name, Buffer.of.length);
    try { new Buffer.of(1); console.log('of-new', 'NO_THROW'); } catch (e) { console.log('of-new', e.constructor.name); }
    console.log('statics', ['from', 'alloc', 'allocUnsafe', 'allocUnsafeSlow', 'isBuffer', 'isEncoding', 'concat', 'byteLength', 'compare']
      .map((k) => k + ':' + Buffer[k].name + '/' + Buffer[k].length).join(' '));
    const b = Buffer.from('abc');
    console.log('instance', b instanceof Buffer, b instanceof Uint8Array, b.constructor === Buffer, Buffer.isBuffer(b),
      new Uint8Array(1) instanceof Buffer, Buffer.isBuffer(new Uint8Array(1)), new Buffer('x') instanceof Buffer);
    console.log('typed-methods', show(b.map((x) => x + 1)), show(b.filter((x) => x > 97)),
      show(Uint8Array.prototype.slice.call(b, 1)), show(Uint8Array.prototype.subarray.call(b, 1)),
      show(b.subarray(1)), Buffer.isBuffer(b.reverse()), show(Uint8Array.from.call(Buffer[Symbol.species], [1])));

    // class X extends Buffer: the constructor returns a plain Buffer, as Node.
    class X extends Buffer { hello() { return 'hi'; } }
    for (const args of [[2], ['ab'], ['6162', 'hex']]) {
      const x = new X(...args);
      console.log('extends', JSON.stringify(args), show(x), x instanceof X, x instanceof Buffer, typeof x.hello,
        proto(x) === Buffer.prototype);
    }
    console.log('extends-instanceof', Buffer.from('a') instanceof X, Object.create(X.prototype) instanceof X,
      Object.create(X.prototype) instanceof Buffer, X.from === Buffer.from, X[Symbol.species] === species);
    const r = Reflect.construct(Buffer, ['ab'], X);
    console.log('reflect-construct', show(r), r instanceof X);
    try { X(1); console.log('extends-call', 'NO_THROW'); } catch (e) { console.log('extends-call', e.constructor.name); }
  `,
};

export default c;
