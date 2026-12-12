'use strict';
// The enumerated structuredClone matrix (generated): value kinds × containers, the transfer
// option × buffer kinds, argument shapes, and scenario rows (getter order, mutation during the
// clone, marks). `program(cases)` builds one CommonJS file that runs every case and prints one
// JSON line per case: `node p.cjs` and the guest run the same file. In each case `SC` is the
// clone under test (`globalThis.__probeSC` or the global), `WT` the marks' module.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

/** Values: [name, expression]. Expressions see `log` (getter order) and `WT`. */
const ATOMS = [
  // primitives
  ['undefined', 'undefined'],
  ['null', 'null'],
  ['true', 'true'],
  ['false', 'false'],
  ['zero', '0'],
  ['negzero', '-0'],
  ['int', '42'],
  ['int31', '2 ** 31'],
  ['double', '-1.5'],
  ['nan', 'NaN'],
  ['inf', '-Infinity'],
  ['bigint', '1n'],
  ['bigint-big', '-(2n ** 70n)'],
  ['str-empty', "''"],
  ['str', "'abc'"],
  ['str-2byte', "'é😀'"],
  ['str-lone-surrogate', "'a\\ud800b'"],
  ['str-long', "'x'.repeat(100000)"],
  // boxed
  ['box-number', 'new Number(-0)'],
  ['box-nan', 'new Number(NaN)'],
  ['box-bool', 'new Boolean(false)'],
  ['box-string', "Object.assign(new String('ab'), { extra: 1 })"],
  ['box-bigint', 'Object(5n)'],
  ['box-symbol', "Object(Symbol('s'))"],
  ['number-prototype', 'Number.prototype'],
  // Date
  ['date', 'new Date(0)'],
  ['date-invalid', 'new Date(NaN)'],
  ['date-max', 'new Date(8.64e15)'],
  ['date-props', 'Object.assign(new Date(1), { extra: 1 })'],
  ['date-subclass', 'new (class D extends Date {})(5)'],
  // RegExp
  ['regexp', '/a+b/'],
  ['regexp-flags', '/a/dgimsy'],
  ['regexp-u', '/\\p{L}+/dgimsuy'],
  ['regexp-v', '/[\\p{L}--a]/v'],
  ['regexp-lastindex', '(() => { const r = /a/g; r.lastIndex = 3; return r; })()'],
  ['regexp-props', 'Object.assign(/x/, { extra: 1 })'],
  ['regexp-escape', '/\\/\\n[/]/'],
  ['regexp-subclass', "new (class R extends RegExp {})('z', 'g')"],
  // errors
  ['error', "new Error('m')"],
  ['error-empty', 'new Error()'],
  ['evalerror', "new EvalError('m')"],
  ['rangeerror', "new RangeError('m')"],
  ['referenceerror', "new ReferenceError('m')"],
  ['syntaxerror', "new SyntaxError('m')"],
  ['typeerror', "new TypeError('m')"],
  ['urierror', "new URIError('m')"],
  ['aggregateerror', "new AggregateError([1, new Error('in')], 'agg')"],
  ['error-cause-prim', "new Error('m', { cause: 7 })"],
  ['error-cause-obj', "new Error('m', { cause: { a: [1] } })"],
  ['error-cause-self', "(() => { const e = new Error('m'); e.cause = e; return e; })()"],
  ['error-cause-undefined', "new Error('m', { cause: undefined })"],
  [
    'error-cause-accessor',
    "(() => { const e = new Error('m'); Object.defineProperty(e, 'cause', { get() { log.push('get cause'); return 1; } }); return e; })()",
  ],
  ['error-props', "Object.assign(new Error('m'), { extra: 1, code: 'E' })"],
  ['error-name-own', "(() => { const e = new Error('m'); e.name = 'TypeError'; return e; })()"],
  [
    'error-name-custom',
    "(() => { const e = new RangeError('m'); e.name = 'Custom'; return e; })()",
  ],
  [
    'error-name-getter',
    "(() => { const e = new Error('m'); Object.defineProperty(e, 'name', { get() { log.push('get name'); return 'SyntaxError'; } }); return e; })()",
  ],
  [
    'error-name-object',
    "(() => { const e = new Error('m'); e.name = { toString() { log.push('name toString'); return 'URIError'; } }; return e; })()",
  ],
  [
    'error-message-number',
    "(() => { const e = new Error(); Object.defineProperty(e, 'message', { value: 12, writable: true, configurable: true }); return e; })()",
  ],
  [
    'error-message-object',
    "(() => { const e = new Error(); e.message = { toString() { log.push('message toString'); return 'tm'; } }; return e; })()",
  ],
  [
    'error-message-accessor',
    "(() => { const e = new Error(); Object.defineProperty(e, 'message', { get() { log.push('get message'); return 'am'; } }); return e; })()",
  ],
  ['error-message-inherited', '(() => { const e = Object.create(Error.prototype); return e; })()'],
  ['error-stack-deleted', "(() => { const e = new Error('m'); delete e.stack; return e; })()"],
  ['error-stack-number', "(() => { const e = new Error('m'); e.stack = 5; return e; })()"],
  [
    'error-stack-string',
    "(() => { const e = new Error('m'); e.stack = 'custom stack'; return e; })()",
  ],
  [
    'error-stack-getter',
    "(() => { const e = new Error('m'); Object.defineProperty(e, 'stack', { get() { log.push('get stack'); return 'gs'; } }); return e; })()",
  ],
  ['error-subclass', "new (class MyError extends Error {})('m')"],
  ['error-null-proto', "Object.setPrototypeOf(new TypeError('m'), null)"],
  ['error-prototype', 'Error.prototype'],
  ['domexception', "new DOMException('m', 'AbortError')"],
  ['domexception-default', 'new DOMException()'],
  ['domexception-custom', "new DOMException('m', 'Whatever')"],
  ['domexception-props', "Object.assign(new DOMException('m', 'DataCloneError'), { extra: 1 })"],
  // collections
  ['map', "new Map([[1, 'a'], ['k', { v: 2 }], [{ o: 1 }, [3]]])"],
  ['map-empty', 'new Map()'],
  ['map-props', 'Object.assign(new Map([[1, 2]]), { extra: 1 })'],
  ['map-subclass', 'new (class M extends Map {})([[1, 2]])'],
  ['map-negzero-key', 'new Map([[-0, 1]])'],
  ['set', "new Set([1, 'a', { v: 2 }, NaN])"],
  ['set-empty', 'new Set()'],
  ['set-subclass', 'new (class S extends Set {})([1])'],
  // arrays
  ['array-empty', '[]'],
  ['array-smi', '[1, 2, 3]'],
  ['array-double', '[1.5, -0, NaN]'],
  ['array-mixed', "[1, 'a', { b: 2 }, [3], null, undefined]"],
  ['array-holey', '[1, , 3]'],
  ['array-holey-filled', '(() => { const a = [1, , 3]; a[1] = 2; return a; })()'],
  ['array-sparse', '(() => { const a = []; a[1000] = 1; a[5] = 2; return a; })()'],
  ['array-length-only', 'new Array(5)'],
  ['array-props', "Object.assign([1, 2], { extra: 'x', 7: 'seven' })"],
  [
    'array-accessor-elem',
    "(() => { const a = [1, 2]; Object.defineProperty(a, 0, { get() { log.push('get 0'); return 'g'; }, enumerable: true }); return a; })()",
  ],
  [
    'array-nonenum-elem',
    '(() => { const a = [1, 2, 3]; Object.defineProperty(a, 1, { value: 9, enumerable: false }); return a; })()',
  ],
  ['array-frozen', 'Object.freeze([1, { a: 1 }])'],
  ['array-subclass', 'new (class A extends Array {})(1, 2)'],
  ['array-prototype', 'Array.prototype'],
  ['array-big-sparse', '(() => { const a = []; a.length = 2 ** 32 - 1; a[7] = 1; return a; })()'],
  // objects
  ['object-empty', '({})'],
  ['object', "({ a: 1, b: 'x', c: [1], d: { e: null } })"],
  ['object-int-keys', "({ b: 1, 2: 'two', a: 2, 1: 'one', '-1': 'neg', '01': 'lead' })"],
  [
    'object-getters',
    "({ get a() { log.push('get a'); return 1; }, b: 2, get c() { log.push('get c'); return 3; } })",
  ],
  ['object-symbol-keys', "({ [Symbol('s')]: 1, a: 2, [Symbol.iterator]: 3 })"],
  ['object-nonenum', "Object.defineProperty({ a: 1 }, 'hidden', { value: 2, enumerable: false })"],
  [
    'object-setter-only',
    "Object.defineProperty({}, 'w', { set(v) { log.push('set w'); }, enumerable: true })",
  ],
  ['object-null-proto', 'Object.assign(Object.create(null), { a: 1 })'],
  ['object-proto-key', 'JSON.parse(\'{"__proto__": {"x": 1}, "a": 2}\')'],
  ['object-frozen', 'Object.freeze({ a: 1 })'],
  ['object-tojson', '({ a: 1, toJSON() { return 2; } })'],
  ['object-inherited', 'Object.create({ inherited: 1 }, { own: { value: 2, enumerable: true } })'],
  ['object-spoofed-tag', "({ [Symbol.toStringTag]: 'Map', a: 1 })"],
  ['object-proto-map', 'Object.setPrototypeOf({ a: 1 }, Map.prototype)'],
  ['object-proto-array', 'Object.setPrototypeOf({ 0: 1, length: 1 }, Array.prototype)'],
  [
    'class-instance',
    'new (class P { constructor() { this.x = 1; } get y() { return 2; } m() {} })()',
  ],
  ['class-private', 'new (class Q { #p = 1; pub = 2; })()'],
  ['math', 'Math'],
  ['json', 'JSON'],
  ['reflect', 'Reflect'],
  // buffers
  ['arraybuffer', 'new Uint8Array([1, 2, 3]).buffer'],
  ['arraybuffer-empty', 'new ArrayBuffer(0)'],
  [
    'arraybuffer-resizable',
    '(() => { const b = new ArrayBuffer(2, { maxByteLength: 8 }); new Uint8Array(b).set([5, 6]); return b; })()',
  ],
  ['arraybuffer-detached', '(() => { const b = new ArrayBuffer(4); b.transfer(); return b; })()'],
  ['arraybuffer-props', 'Object.assign(new ArrayBuffer(1), { extra: 1 })'],
  [
    'sharedarraybuffer',
    '(() => { const s = new SharedArrayBuffer(4); new Uint8Array(s)[0] = 9; return s; })()',
  ],
  ['sharedarraybuffer-growable', 'new SharedArrayBuffer(2, { maxByteLength: 8 })'],
  ...[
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
  ].map((t) => [
    `ta-${t}`,
    `(() => { const b = new ArrayBuffer(32); for (let i = 0; i < 32; i++) new Uint8Array(b)[i] = i * 7; return new ${t}(b, 8, 2); })()`,
  ]),
  [
    'dataview',
    '(() => { const b = new Uint8Array([1, 2, 3, 4, 5]).buffer; return new DataView(b, 1, 3); })()',
  ],
  ['ta-props', 'Object.assign(new Uint8Array([1]), { extra: 1 })'],
  [
    'ta-length-tracking',
    '(() => { const b = new ArrayBuffer(4, { maxByteLength: 16 }); return new Uint8Array(b, 1); })()',
  ],
  [
    'ta-length-tracking-int16',
    '(() => { const b = new ArrayBuffer(4, { maxByteLength: 12 }); return new Uint16Array(b, 2); })()',
  ],
  [
    'ta-length-tracking-int32',
    '(() => { const b = new ArrayBuffer(4, { maxByteLength: 16 }); return new Int32Array(b); })()',
  ],
  [
    'ta-length-tracking-float16',
    '(() => { const b = new ArrayBuffer(2, { maxByteLength: 8 }); return new Float16Array(b); })()',
  ],
  [
    'ta-length-tracking-float64',
    '(() => { const b = new ArrayBuffer(8, { maxByteLength: 24 }); return new Float64Array(b); })()',
  ],
  [
    'ta-fixed-len-eq-max',
    '(() => { const b = new ArrayBuffer(4, { maxByteLength: 4 }); return new Uint8Array(b, 0, 4); })()',
  ],
  [
    'ta-fixed-int32-len-eq-max',
    '(() => { const b = new ArrayBuffer(8, { maxByteLength: 8 }); return new Int32Array(b, 0, 2); })()',
  ],
  [
    'ta-zero-fixed-resizable',
    '(() => { const b = new ArrayBuffer(0, { maxByteLength: 8 }); return new Uint8Array(b, 0, 0); })()',
  ],
  [
    'ta-zero-tracking-resizable',
    '(() => { const b = new ArrayBuffer(0, { maxByteLength: 8 }); return new Uint8Array(b); })()',
  ],
  [
    'dataview-length-tracking',
    '(() => { const b = new ArrayBuffer(4, { maxByteLength: 16 }); return new DataView(b, 2); })()',
  ],
  [
    'dataview-fixed-len-eq-max',
    '(() => { const b = new ArrayBuffer(4, { maxByteLength: 4 }); return new DataView(b, 0, 4); })()',
  ],
  [
    'dataview-length-tracking-len-eq-max',
    '(() => { const b = new ArrayBuffer(4, { maxByteLength: 4 }); return new DataView(b); })()',
  ],
  [
    'ta-out-of-bounds',
    '(() => { const b = new ArrayBuffer(8, { maxByteLength: 16 }); const v = new Uint8Array(b, 4, 4); b.resize(2); return v; })()',
  ],
  [
    'dataview-out-of-bounds',
    '(() => { const b = new ArrayBuffer(8, { maxByteLength: 16 }); const v = new DataView(b, 4, 4); b.resize(2); return v; })()',
  ],
  [
    'ta-detached',
    '(() => { const b = new ArrayBuffer(4); const v = new Uint8Array(b); b.transfer(); return v; })()',
  ],
  [
    'ta-on-sab',
    '(() => { const s = new SharedArrayBuffer(8); new Uint8Array(s)[3] = 3; return new Uint16Array(s, 2, 2); })()',
  ],
  [
    'views-share-buffer',
    '(() => { const b = new ArrayBuffer(8); return [new Uint8Array(b, 0, 4), new Int16Array(b, 4, 2), b]; })()',
  ],
  ['buffer-pooled', "Buffer.from('hi')"],
  ['buffer-alloc', 'Buffer.alloc(3, 1)'],
  ['buffer-pool-slab', "Buffer.from('pool').buffer"],
  // Blob, File
  ['blob', "new Blob(['ab', new Uint8Array([99])], { type: 'text/x' })"],
  ['blob-empty', 'new Blob()'],
  ['blob-slice', "new Blob(['abcdef']).slice(1, 4, 'x/y')"],
  ['blob-props', "Object.assign(new Blob(['a']), { extra: 1 })"],
  ['file', "new File(['abc'], 'n.txt', { type: 't/p', lastModified: 42 })"],
  // uncloneable
  ['function', 'function f() {}'],
  ['arrow', '() => 1'],
  ['class', 'class K {}'],
  ['bound', '(function g() {}).bind(null)'],
  ['async-function', 'async function af() {}'],
  ['long-function', `function longName() { return ${'1 + '.repeat(60)}1; }`],
  ['symbol', "Symbol('d')"],
  ['symbol-nodesc', 'Symbol()'],
  ['symbol-registered', "Symbol.for('reg')"],
  ['weakmap', 'new WeakMap()'],
  ['weakset', 'new WeakSet()'],
  ['weakref', 'new WeakRef({})'],
  ['finalization-registry', 'new FinalizationRegistry(() => {})'],
  ['promise', 'Promise.resolve(1)'],
  ['proxy-object', 'new Proxy({ a: 1 }, {})'],
  ['proxy-array', 'new Proxy([1], {})'],
  ['proxy-function', 'new Proxy(function pf() {}, {})'],
  ['proxy-revoked', '(() => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; })()'],
  ['generator', '(function* gen() {})()'],
  ['array-iterator', '[1][Symbol.iterator]()'],
  ['map-iterator', 'new Map().entries()'],
  ['arguments', '(function () { return arguments; })(1, 2)'],
  ['global', 'globalThis'],
  ['intl', 'new Intl.NumberFormat()'],
  ['weakmap-null-proto', 'Object.setPrototypeOf(new WeakMap(), null)'],
  [
    'promise-tag-spoof',
    "Object.defineProperty(Promise.resolve(), Symbol.toStringTag, { value: 'X' })",
  ],
  [
    'object-ctor-function-data',
    '({ constructor: function Named() {} , toString: Object.prototype.toString })',
  ],
  ['url', "new URL('https://example.com/a')"],
  ['urlsearchparams', "new URLSearchParams('a=1')"],
  ['abort-signal', 'new AbortController().signal'],
  ['abort-controller', 'new AbortController()'],
  ['event-target', 'new EventTarget()'],
  ['event', "new Event('x')"],
  ['custom-event', "new CustomEvent('x', { detail: 1 })"],
  ['text-decoder', 'new TextDecoder()'],
  ['text-encoder', 'new TextEncoder()'],
  ['intl-segmenter-segments', "new Intl.Segmenter('en', { granularity: 'word' }).segment('a b')"],
  [
    'intl-segmenter-iterator',
    "new Intl.Segmenter('en', { granularity: 'word' }).segment('a b')[Symbol.iterator]()",
  ],
  ['wasm-memory', 'new WebAssembly.Memory({ initial: 1 })'],
  // V8 kinds a JS brand check cannot see, and spoofs of them
  ['promise-like-object', 'Object.create(Promise.prototype)'],
  ['promise-null-proto', 'Object.setPrototypeOf(Promise.resolve(), null)'],
  ['iterator-like-object', 'Object.create(Object.getPrototypeOf([][Symbol.iterator]()))'],
  ['map-iterator-null-proto', 'Object.setPrototypeOf(new Map().keys(), null)'],
  [
    'arguments-tagged',
    "(() => { const a = Function('return (function () { return arguments; })(1)')(); Object.defineProperty(a, Symbol.toStringTag, { value: 'X' }); delete a.callee; return a; })()",
  ],
  ['arguments-strict', "(function () { 'use strict'; return arguments; })(1)"],
  ['generator-null-proto', 'Object.setPrototypeOf((function* () {})(), null)'],
  ['object-own-tag-arguments', "({ a: 1, [Symbol.toStringTag]: 'Arguments' })"],
  [
    'object-proxy-proto',
    "Object.setPrototypeOf({ a: 1 }, new Proxy({}, { get(t, k) { log.push('trap get ' + String(k)); }, getOwnPropertyDescriptor(t, k) { log.push('trap gopd ' + String(k)); } }))",
  ],
  [
    'error-captured-object',
    '(() => { const o = { a: 1 }; Error.captureStackTrace(o); return o; })()',
  ],
  ['wasm-module', 'new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))'],
  ['wasm-memory-shared', 'new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true })'],
  ['wasm-global', "new WebAssembly.Global({ value: 'i32' }, 1)"],
  ['wasm-table', "new WebAssembly.Table({ initial: 0, element: 'anyfunc' })"],
  [
    'wasm-instance',
    'new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])))',
  ],
  ['wasm-memory-buffer', 'new WebAssembly.Memory({ initial: 1 }).buffer'],
  ['generator-fn-proto', '(function* () {}).prototype'],
  ['async-generator-fn-proto', '(async function* () {}).prototype'],
  // Unsupported V8 intrinsic families (Node throws DataCloneError) + negative controls (cloneable).
  ['disposable-stack', 'new DisposableStack()'],
  ['disposable-stack-null-proto', 'Object.setPrototypeOf(new DisposableStack(), null)'],
  ['async-disposable-stack', 'new AsyncDisposableStack()'],
  ['async-disposable-stack-null-proto', 'Object.setPrototypeOf(new AsyncDisposableStack(), null)'],
  ['wasm-tag', "new WebAssembly.Tag({ parameters: ['i32'] })"],
  [
    'wasm-tag-null-proto',
    "Object.setPrototypeOf(new WebAssembly.Tag({ parameters: ['i32'] }), null)",
  ],
  ['wasm-jstag', 'WebAssembly.JSTag'],
  [
    'wasm-exception',
    "new WebAssembly.Exception(new WebAssembly.Tag({ parameters: ['i32'] }), [42])",
  ],
  [
    'wasm-exception-null-proto',
    "Object.setPrototypeOf(new WebAssembly.Exception(new WebAssembly.Tag({ parameters: ['i32'] }), [42]), null)",
  ],
  ['iterator-from-plain', 'Iterator.from({ next() { return { done: true }; } })'],
  [
    'iterator-subclass',
    'new (class MyIter extends Iterator { next() { return { done: true }; } })()',
  ],
  ['disposable-stack-proto', 'DisposableStack.prototype'],
  ['wasm-tag-proto', 'WebAssembly.Tag.prototype'],
  ['wasm-exception-proto', 'WebAssembly.Exception.prototype'],
  // Node classes with a transfer mode (host objects in Node)
  ['keyobject', "require('node:crypto').createSecretKey(Buffer.from('k'))"],
  ['blocklist', "new (require('node:net').BlockList)()"],
  ['socketaddress', "new (require('node:net').SocketAddress)()"],
  ['histogram', "require('node:perf_hooks').createHistogram()"],
  ['eventloop-histogram', "require('node:perf_hooks').monitorEventLoopDelay()"],
  ['process', 'process'],
  ['readable', "new (require('node:stream').Readable)()"],
  // marks
  ['uncloneable-object', '(() => { const o = { a: 1 }; WT.markAsUncloneable(o); return o; })()'],
  [
    'uncloneable-class-instance',
    '(() => { const o = new (class C {})(); WT.markAsUncloneable(o); return o; })()',
  ],
  ['uncloneable-array', '(() => { const o = [1]; WT.markAsUncloneable(o); return o; })()'],
  [
    'uncloneable-error',
    "(() => { const o = new Error('m'); WT.markAsUncloneable(o); return o; })()",
  ],
  ['uncloneable-map', '(() => { const o = new Map(); WT.markAsUncloneable(o); return o; })()'],
  ['uncloneable-date', '(() => { const o = new Date(0); WT.markAsUncloneable(o); return o; })()'],
  [
    'uncloneable-arraybuffer',
    '(() => { const o = new ArrayBuffer(1); WT.markAsUncloneable(o); return o; })()',
  ],
  [
    'uncloneable-null-proto',
    '(() => { const o = Object.create(null); WT.markAsUncloneable(o); return o; })()',
  ],
  [
    'uncloneable-blob',
    "(() => { const o = new Blob(['a']); WT.markAsUncloneable(o); return o; })()",
  ],
  [
    'uncloneable-domexception',
    "(() => { const o = new DOMException('m'); WT.markAsUncloneable(o); return o; })()",
  ],
  [
    'uncloneable-twice',
    '(() => { const o = {}; WT.markAsUncloneable(o); WT.markAsUncloneable(o); return o; })()',
  ],
  [
    'uncloneable-proto',
    '(() => { const p = {}; WT.markAsUncloneable(p); return Object.create(p); })()',
  ],
  [
    'untransferable-object',
    '(() => { const o = { a: 1 }; WT.markAsUntransferable(o); return o; })()',
  ],
  [
    'untransferable-arraybuffer',
    '(() => { const o = new ArrayBuffer(2); WT.markAsUntransferable(o); return o; })()',
  ],
];

/** Containers: [name, wrap(expr) → expression]. */
const CONTAINERS = [
  ['top', (v) => v],
  ['object', (v) => `({ a: 1, v: ${v}, z: 2 })`],
  ['array', (v) => `[1, ${v}, 2]`],
  ['map-value', (v) => `new Map([[1, ${v}], ['z', 2]])`],
  ['map-key', (v) => `new Map([[${v}, 1]])`],
  ['set', (v) => `new Set([1, ${v}])`],
  ['error-cause', (v) => `new Error('outer', { cause: ${v} })`],
  ['shared', (v) => `(() => { const x = ${v}; return { p: x, q: [x], r: new Map([[x, x]]) }; })()`],
  ['cycle', (v) => `(() => { const o = { v: ${v} }; o.self = o; o.list = [o, o.v]; return o; })()`],
  [
    'getter-siblings',
    (v) =>
      `({ get a() { log.push('get a'); return 1; }, v: ${v}, get z() { log.push('get z'); return 2; } })`,
  ],
];

/** Buffers for the transfer axis: [name, setup statements defining `buf` (and `value`)]. */
const TRANSFER_BUFFERS = [
  [
    'arraybuffer',
    'const buf = new Uint8Array([1, 2, 3]).buffer; const value = { buf, view: new Uint8Array(buf, 1) };',
  ],
  [
    'resizable',
    'const buf = new ArrayBuffer(4, { maxByteLength: 8 }); const value = [buf, new Uint8Array(buf)];',
  ],
  ['empty', 'const buf = new ArrayBuffer(0); const value = buf;'],
  ['not-in-value', 'const buf = new ArrayBuffer(4); const value = 1;'],
  ['view-only', 'const buf = new ArrayBuffer(4); const value = new Uint16Array(buf, 2);'],
];
/** Transfer lists: [name, expression over `buf`]. */
const TRANSFER_LISTS = [
  ['none', null],
  ['empty', '[]'],
  ['buf', '[buf]'],
  ['duplicate', '[buf, buf]'],
  ['iterable-set', 'new Set([buf])'],
  ['generator', '(function* () { log.push("yield"); yield buf; })()'],
  ['with-view', '[new Uint8Array(buf)]'],
  ['with-object', '[buf, {}]'],
  ['with-primitive', '[buf, 1]'],
  ['detached', '(() => { const d = new ArrayBuffer(1); d.transfer(); return [d]; })()'],
  ['sab', '[new SharedArrayBuffer(1)]'],
  ['blob', "[new Blob(['a'])]"],
  ['untransferable', '(() => { WT.markAsUntransferable(buf); return [buf]; })()'],
  ['pool-slab', "[Buffer.from('x').buffer]"],
  ['getter-list', '{ get transfer() { log.push("get transfer"); return [buf]; } }'],
];

/** Argument shapes: [name, call expression]. */
const ARGS = [
  ['no-args', 'SC()'],
  ['undefined-value', 'SC(undefined)'],
  ['options-undefined', 'SC(1, undefined)'],
  ['options-null', 'SC(1, null)'],
  ['options-number', 'SC(1, 5)'],
  ['options-string', "SC(1, 'x')"],
  ['options-function', 'SC(1, () => {})'],
  ['options-array', 'SC(1, [])'],
  ['transfer-undefined', 'SC(1, { transfer: undefined })'],
  ['transfer-null', 'SC(1, { transfer: null })'],
  ['transfer-number', 'SC(1, { transfer: 5 })'],
  ['transfer-string', "SC(1, { transfer: 'ab' })"],
  ['transfer-array-like', 'SC(1, { transfer: { length: 1, 0: new ArrayBuffer(1) } })'],
  [
    'transfer-getter-throws',
    "SC({ get a() { log.push('get a'); return 1; } }, { get transfer() { log.push('get transfer'); throw 'boom'; } })",
  ],
  [
    'transfer-iterator-throws',
    "SC({ get a() { log.push('get a'); return 1; } }, { transfer: { [Symbol.iterator]() { log.push('iter'); throw 'boom'; } } })",
  ],
  ['transfer-proto', 'SC(1, Object.create({ transfer: [1] }))'],
  ['extra-args', "SC(1, undefined, 'extra')"],
  ['this-bound', 'SC.call({}, 2)'],
  [
    'options-before-value',
    "SC({ get a() { log.push('get a'); return 1; } }, { get transfer() { log.push('get transfer'); return []; } })",
  ],
];

/** Scenarios: [name, statements ending in `return SC(...)`]. */
const SCENARIOS = [
  [
    'getter-throws-stops',
    "const v = { get a() { log.push('a'); return 1; }, get b() { log.push('b'); throw 'boom'; }, get c() { log.push('c'); return 3; } }; return SC(v);",
  ],
  [
    'getter-deletes-later',
    "const v = { get a() { log.push('a'); delete this.b; return 1; }, b: 2, c: 3 }; return SC(v);",
  ],
  [
    'getter-adds-later',
    "const v = { get a() { log.push('a'); this.z = 9; return 1; }, b: 2 }; return SC(v);",
  ],
  [
    'getter-hides-later',
    "const v = { get a() { log.push('a'); Object.defineProperty(this, 'b', { enumerable: false }); return 1; }, b: 2 }; return SC(v);",
  ],
  [
    'getter-redefines-later',
    "const v = { get a() { log.push('a'); Object.defineProperty(this, 'b', { get() { log.push('b2'); return 'new'; }, enumerable: true }); return 1; }, b: 2 }; return SC(v);",
  ],
  [
    'getter-changes-value-later',
    "const v = { get a() { log.push('a'); this.b = 'changed'; return 1; }, b: 2 }; return SC(v);",
  ],
  [
    'getter-int-keys-order',
    "const v = { get b() { log.push('b'); return 1; }, get 2() { log.push('2'); return 2; }, get 1() { log.push('1'); return 3; } }; return SC(v);",
  ],
  [
    'nested-getter-order',
    "const v = { a: { get x() { log.push('a.x'); return 1; } }, get b() { log.push('b'); return { get y() { log.push('b.y'); return 2; } }; } }; return SC(v);",
  ],
  [
    'getter-returns-function',
    "const v = { get a() { log.push('a'); return () => 1; }, get b() { log.push('b'); return 2; } }; return SC(v);",
  ],
  [
    'getter-after-uncloneable',
    "const v = { get a() { log.push('a'); return 1; }, f: Symbol('x'), get b() { log.push('b'); return 2; } }; return SC(v);",
  ],
  [
    'array-shrinks-during',
    "const a = [1, { get x() { log.push('x'); a.length = 1; return 2; } }, 3, 4]; return SC(a);",
  ],
  [
    'array-grows-during',
    "const a = [{ get x() { log.push('x'); a.push(5); return 2; } }, 3]; return SC(a);",
  ],
  [
    'array-hole-during',
    "const a = [{ get x() { log.push('x'); delete a[2]; return 2; } }, 3, 4]; return SC(a);",
  ],
  [
    'array-prop-added-during',
    "const a = [{ get x() { log.push('x'); a.extra = 'e'; return 2; } }, 3]; return SC(a);",
  ],
  [
    'holey-array-prop-added-during',
    "const a = [{ get x() { log.push('x'); a.extra = 'e'; return 2; } }, , 3]; return SC(a);",
  ],
  [
    'array-elem-getter-order',
    "const a = []; Object.defineProperty(a, 1, { get() { log.push('1'); return 'b'; }, enumerable: true }); Object.defineProperty(a, 0, { get() { log.push('0'); return 'a'; }, enumerable: true }); a.p = 1; return SC(a);",
  ],
  [
    'map-mutated-during',
    "const m = new Map(); m.set('a', { get x() { log.push('x'); m.delete('b'); m.set('c', 3); return 1; } }); m.set('b', 2); return SC(m);",
  ],
  [
    'set-mutated-during',
    "const s = new Set(); s.add({ get x() { log.push('x'); s.delete(2); s.add(3); return 1; } }); s.add(2); return SC(s);",
  ],
  [
    'map-key-getter-order',
    "const m = new Map([[{ get k() { log.push('key'); return 1; } }, { get v() { log.push('value'); return 2; } }]]); return SC(m);",
  ],
  [
    'buffer-mutated-after-seen',
    "const b = new Uint8Array([1, 2]).buffer; const v = { b, get later() { log.push('later'); new Uint8Array(b)[0] = 99; return 1; } }; return SC(v);",
  ],
  [
    'transferred-mutated-after-seen',
    "const b = new Uint8Array([1, 2]).buffer; const v = { b, get later() { log.push('later'); new Uint8Array(b)[0] = 99; return 1; } }; return SC(v, { transfer: [b] });",
  ],
  [
    'transferred-detached-during',
    "const b = new ArrayBuffer(2); const v = { get a() { log.push('a'); b.transfer(); return 1; } }; return SC(v, { transfer: [b] });",
  ],
  [
    'transferred-cloned-during',
    "const b = new ArrayBuffer(2); const v = { get a() { log.push('a'); SC(null, { transfer: [b] }); return 1; } }; return SC(v, { transfer: [b] });",
  ],
  [
    'detached-before-in-value',
    "const b = new ArrayBuffer(2); const v = { get a() { log.push('a'); b.transfer(); return 1; }, b }; return SC(v);",
  ],
  [
    'resized-during',
    "const b = new ArrayBuffer(4, { maxByteLength: 8 }); const v = { get a() { log.push('a'); b.resize(8); return 1; }, b }; return SC(v);",
  ],
  [
    'view-oob-during',
    "const b = new ArrayBuffer(8, { maxByteLength: 8 }); const v = { get a() { log.push('a'); b.resize(1); return 1; }, t: new Uint8Array(b, 4, 4) }; return SC(v);",
  ],
  [
    'view-before-buffer',
    'const b = new ArrayBuffer(4); const v = [new Uint8Array(b, 1, 2), b]; return SC(v);',
  ],
  [
    'buffer-before-view',
    'const b = new ArrayBuffer(4); const v = [b, new Uint8Array(b, 1, 2)]; return SC(v);',
  ],
  [
    'error-getter-order',
    "const e = new Error('m', { cause: { get c() { log.push('cause.c'); return 1; } } }); Object.defineProperty(e, 'name', { get() { log.push('name'); return 'TypeError'; } }); Object.defineProperty(e, 'stack', { get() { log.push('stack'); return 's'; } }); e.extra = { get x() { log.push('extra'); return 1; } }; return SC(e);",
  ],
  [
    'error-name-throws',
    "const e = new Error('m'); Object.defineProperty(e, 'name', { get() { log.push('name'); throw 'boom'; } }); return SC(e);",
  ],
  ['error-cause-uncloneable', "return SC(new Error('m', { cause: () => 1 }));"],
  [
    'error-in-getter-sibling',
    "const v = { get a() { log.push('a'); return new Error('x'); }, b: 1 }; return SC(v);",
  ],
  [
    'uncloneable-in-cause-mark',
    "const o = {}; WT.markAsUncloneable(o); return SC(new Error('m', { cause: o }));",
  ],
  [
    'uncloneable-behind-getter',
    "const o = {}; WT.markAsUncloneable(o); return SC({ get a() { log.push('a'); return o; }, get b() { log.push('b'); return 2; } });",
  ],
  ['uncloneable-in-map', 'const o = {}; WT.markAsUncloneable(o); return SC(new Map([[1, o]]));'],
  ['uncloneable-in-array', 'const o = {}; WT.markAsUncloneable(o); return SC([1, o]);'],
  [
    'uncloneable-after-getter',
    "const o = {}; WT.markAsUncloneable(o); return SC({ get a() { log.push('a'); return 1; }, o, get b() { log.push('b'); return 2; } });",
  ],
  [
    'mark-returns',
    'return [WT.markAsUncloneable({}), WT.markAsUncloneable(1), WT.markAsUntransferable(null), WT.markAsUntransferable(1)];',
  ],
  [
    'mark-args',
    'return [WT.isMarkedAsUntransferable(), WT.isMarkedAsUntransferable(null), WT.isMarkedAsUntransferable(1)];',
  ],
  [
    'is-marked-pool',
    "return [WT.isMarkedAsUntransferable(Buffer.from('x').buffer), WT.isMarkedAsUntransferable(Buffer.alloc(9000).buffer), WT.isMarkedAsUntransferable(Buffer.allocUnsafe(1).buffer), WT.isMarkedAsUntransferable(new ArrayBuffer(1))];",
  ],
  [
    'is-marked-after-mark',
    'const o = {}; const b = new ArrayBuffer(1); WT.markAsUntransferable(o); WT.markAsUntransferable(b); return [WT.isMarkedAsUntransferable(o), WT.isMarkedAsUntransferable(b), WT.isMarkedAsUntransferable(Object.create(o))];',
  ],
  [
    'untransferable-arraybuffer-transfer',
    'const b = new ArrayBuffer(2); WT.markAsUntransferable(b); return b.transfer();',
  ],
  [
    'untransferable-view-marked',
    'const b = new ArrayBuffer(2); const v = new Uint8Array(b); WT.markAsUntransferable(v); return [WT.isMarkedAsUntransferable(v), WT.isMarkedAsUntransferable(b), SC(v, { transfer: [b] })];',
  ],
  [
    'uncloneable-then-transfer',
    'const b = new ArrayBuffer(2); WT.markAsUncloneable(b); return SC(b, { transfer: [b] });',
  ],
  [
    'mark-functions',
    "return ['markAsUncloneable', 'markAsUntransferable', 'isMarkedAsUntransferable'].map((k) => [k, WT[k].name, WT[k].length, 'prototype' in WT[k]]);",
  ],
  [
    'global-descriptor',
    "const d = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone'); return [typeof d.value, d.writable, d.enumerable, d.configurable, d.value.name, d.value.length, 'prototype' in d.value];",
  ],
  ['worker-threads-has-no-clone', "return 'structuredClone' in require('node:worker_threads');"],
  ['blob-twice-identity', "const b = new Blob(['x']); return SC([b, b, { b }]);"],
  ['blob-transfer-list', "const b = new Blob(['x']); return SC(b, { transfer: [b] });"],
  [
    'process-env',
    'const r = SC(process.env); return [Object.getPrototypeOf(r) === Object.prototype, typeof r, Object.keys(r).length === Object.keys(process.env).length];',
  ],
  [
    'deep-nesting',
    'let v = 1; for (let i = 0; i < 2000; i++) v = [v]; let r = SC(v); let n = 0; while (Array.isArray(r)) { r = r[0]; n++; } return n;',
  ],
  [
    'very-deep-nesting',
    'let v = 1; for (let i = 0; i < 200000; i++) v = { v }; return SC(v) !== undefined;',
  ],
  [
    'large-array',
    'const a = new Array(100000).fill(0).map((_, i) => i); const r = SC(a); return [r.length, r[99999]];',
  ],
  [
    'clone-result-mutable',
    'const r = SC(Object.freeze({ a: 1 })); r.a = 2; return [r.a, Object.isFrozen(r)];',
  ],
  [
    'error-clone-stack-equals',
    "const e = new RangeError('x'); const r = SC(e); return [r.stack === e.stack, r instanceof RangeError, r.constructor === RangeError];",
  ],
  ['error-clone-toString', "return String(SC(new TypeError('tm')));"],
  [
    'domexception-clone-stack-equals',
    "const e = new DOMException('m', 'AbortError'); const r = SC(e); return [r.stack === e.stack, r instanceof DOMException, r.code, Object.getOwnPropertyNames(r).join()];",
  ],
  [
    'regexp-clone-works',
    "const r = SC(/(a)(b)?/dg); return [r.exec('xab').indices.length, r.lastIndex];",
  ],
  [
    'date-clone-independent',
    'const d = new Date(5); const r = SC(d); d.setTime(9); return r.getTime();',
  ],
  [
    'sab-shared',
    'const s = new SharedArrayBuffer(4); const r = SC(s); new Uint8Array(s)[1] = 7; return [new Uint8Array(r)[1], r === s];',
  ],
  [
    'sab-twice-identity',
    'const s = new SharedArrayBuffer(4); const r = SC([s, s]); return r[0] === r[1];',
  ],
  [
    'transfer-keeps-bytes',
    'const b = new Uint8Array([4, 5]).buffer; const r = SC(b, { transfer: [b] }); return [new Uint8Array(r).join(), b.byteLength, b.detached];',
  ],
  [
    'transfer-resizable-keeps-max',
    'const b = new ArrayBuffer(2, { maxByteLength: 9 }); const r = SC(b, { transfer: [b] }); return [r.resizable, r.maxByteLength, r.byteLength];',
  ],
  [
    'transfer-view-follows',
    'const b = new ArrayBuffer(4); const v = new Uint8Array(b, 1); const r = SC(v, { transfer: [b] }); return [r.length, r.byteOffset, r.buffer.byteLength, v.length];',
  ],
  [
    'transfer-error-leaves-buffer',
    'const b = new ArrayBuffer(4); try { SC({ b, f() {} }, { transfer: [b] }); } catch (e) { return [e.name, b.byteLength, b.detached]; } return "no throw";',
  ],
  ['new-call-object', 'return new SC({ a: 1 });'],
  [
    'new-call-primitive',
    'const r = new SC(1); return [typeof r, Object.getPrototypeOf(r) === SC.prototype];',
  ],
  [
    'esm-namespace',
    "require('node:fs').writeFileSync('ns-probe.mjs', 'export const a = 1;'); return SC(require('./ns-probe.mjs'));",
  ],
  [
    'esm-namespace-default',
    "require('node:fs').writeFileSync('ns-probe2.mjs', 'export default { a: 1 };'); return SC(require('./ns-probe2.mjs').default);",
  ],
  [
    'filehandle',
    "const fh = await require('node:fs').promises.open(tmpFile()); try { return SC(fh); } finally { await fh.close(); }",
  ],
  [
    'filehandle-transfer',
    "const fh = await require('node:fs').promises.open(tmpFile()); try { const r = SC(fh, { transfer: [fh] }); const fd = fh.fd; await r.close(); return [fd, r.constructor.name]; } finally { if (fh.fd !== -1) await fh.close(); }",
  ],
  ['proxy-in-transfer', 'return SC(1, { transfer: [new Proxy(new ArrayBuffer(1), {})] });'],
  [
    'error-own-props-not-read',
    "const e = new Error('m'); Object.defineProperty(e, 'extra', { get() { log.push('extra'); return 1; }, enumerable: true }); return SC(e);",
  ],
  [
    'object-proxy-proto-read',
    "const o = Object.setPrototypeOf({ a: 1 }, new Proxy({}, { get(t, k) { log.push('get ' + String(k)); }, getOwnPropertyDescriptor(t, k) { log.push('gopd ' + String(k)); }, getPrototypeOf() { log.push('getPrototypeOf'); return null; } })); return SC({ o, f() {} });",
  ],
  [
    'depth-limit',
    'let lo = 1000, hi = 400000; while (hi - lo > 1000) { const mid = (lo + hi) >> 1; let v = 1; for (let i = 0; i < mid; i++) v = [v]; try { SC(v); lo = mid; } catch { hi = mid; } } return lo > 2000;',
  ],
  [
    'transfer-arraybuffer-transfer-wrapper',
    'const b = new ArrayBuffer(4); const t = ArrayBuffer.prototype.transfer; return [t.name, t.length];',
  ],
  [
    'toStringTag-getter-plain',
    "const o = { a: 1, get [Symbol.toStringTag]() { log.push('tag'); return 'X'; } }; return SC(o);",
  ],
  [
    'toStringTag-getter-throws',
    "const o = { a: 1, get [Symbol.toStringTag]() { log.push('tag'); throw new Error('boom'); } }; return SC(o);",
  ],
  [
    'toStringTag-getter-arguments',
    "const o = { a: 1, get [Symbol.toStringTag]() { log.push('tag'); return 'Arguments'; } }; return SC(o);",
  ],
  [
    'toStringTag-getter-proto',
    "const p = { get [Symbol.toStringTag]() { log.push('proto-tag'); return 'Arguments'; } }; return SC(Object.assign(Object.create(p), { a: 1 }));",
  ],
  [
    'toStringTag-getter-uncloneable',
    "const o = Object.setPrototypeOf(new WeakRef({}), null); Object.defineProperty(o, Symbol.toStringTag, { get() { log.push('tag'); return 'Custom'; } }); return SC(o);",
  ],
  [
    'regexp-own-global-getter',
    "const r = /a/g; Object.defineProperty(r, 'global', { get() { log.push('global'); return false; }, configurable: true }); return SC(r);",
  ],
  [
    'regexp-subclass-unicode-getter',
    "class R extends RegExp { get unicode() { log.push('unicode'); throw new Error('u-boom'); } } return SC(new R('a', 'u'));",
  ],
  [
    'global-regexp-replaced',
    'const orig = globalThis.RegExp; try { globalThis.RegExp = undefined; return SC({ a: 1 }); } finally { globalThis.RegExp = orig; }',
  ],
  [
    'object-proto-get-accessor',
    "Object.defineProperty(Object.prototype, 'get', { get() { log.push('proto-get'); return () => 1; }, configurable: true }); try { return SC({ x: 1 }); } finally { delete Object.prototype.get; }",
  ],
  [
    'array-proto-0-setter',
    "Object.defineProperty(Array.prototype, '0', { set() { log.push('arr-set-0'); }, get() { return undefined; }, configurable: true }); try { return SC({ x: 1 }); } finally { delete Array.prototype['0']; }",
  ],
  [
    'transfer-wasm-buffer-no-partial-detach',
    "const b1 = new ArrayBuffer(4); const wb = new WebAssembly.Memory({ initial: 1 }).buffer; try { SC({ get a() { log.push('a'); return 1; } }, { transfer: [b1, wb] }); return ['ok', b1.detached]; } catch (e) { return [e.name, e.code, e.message, b1.detached]; }",
  ],
  [
    'transfer-marked-untransferable-during',
    "const b1 = new ArrayBuffer(4), b2 = new ArrayBuffer(4); try { SC({ get x() { log.push('x'); WT.markAsUntransferable(b2); return 1; } }, { transfer: [b1, b2] }); return ['ok', b1.detached, b2.detached]; } catch (e) { return [e.name, e.message, b1.detached, b2.detached]; }",
  ],
  [
    'transfer-view-resized-smaller-during',
    "const ab = new ArrayBuffer(4, { maxByteLength: 8 }); const v = new Uint8Array(ab, 0, 4); return SC({ v, get x() { log.push('x'); ab.resize(2); return 1; } }, { transfer: [ab] });",
  ],
  [
    'transfer-view-detached-during',
    "const ab = new ArrayBuffer(4); const v = new Uint8Array(ab, 0, 4); return SC({ v, get x() { log.push('x'); ab.transfer(); return 1; } }, { transfer: [ab] });",
  ],
  [
    'rab-resized-larger-during-view',
    'const b = new ArrayBuffer(8, { maxByteLength: 16 }); return SC({ b, get x() { b.resize(16); return new Uint8Array(b, 8, 8); } });',
  ],
  ['rab-max-2-32', 'return SC(new ArrayBuffer(0, { maxByteLength: 2 ** 32 }));'],
  ['rab-max-uint32', 'return SC(new ArrayBuffer(0, { maxByteLength: 2 ** 32 - 1 }));'],
  ['mark-uncloneable-live-proxy', 'WT.markAsUncloneable(new Proxy({}, {})); return "ok";'],
  [
    'mark-uncloneable-revoked-proxy',
    'const p = Proxy.revocable({}, {}); p.revoke(); WT.markAsUncloneable(p.proxy); return "ok";',
  ],
  ['mark-untransferable-live-proxy', 'WT.markAsUntransferable(new Proxy({}, {})); return "ok";'],
  [
    'mark-untransferable-revoked-proxy',
    'const p = Proxy.revocable({}, {}); p.revoke(); WT.markAsUntransferable(p.proxy); return "ok";',
  ],
  [
    'proxy-ctor-accessor-name',
    "function Named() {} Object.defineProperty(Named, 'name', { get() { log.push('name'); return 'X'; }, configurable: true }); return SC(new Proxy(new Named(), {}));",
  ],
  [
    'domexception-legacy-code-constructor',
    "const d = new DOMException('m', 'constructor'); return [typeof d.code, d.code];",
  ],
  [
    'host-finish-order-and-nested-blob',
    "const b1 = new Blob(['a']), b2 = new Blob(['b']), b3 = new Blob(['c']); const kC = Object.getOwnPropertySymbols(Blob.prototype).find((s) => s.description === 'messaging_clone_symbol'); const orig = Blob.prototype[kC]; b1[kC] = function () { log.push('h1'); const r = orig.call(this); const d = r.data; r.data = { get handle() { log.push('d1'); return d.handle; }, type: d.type, size: d.size, extra: b3 }; return r; }; b2[kC] = function () { log.push('h2'); const r = orig.call(this); const d = r.data; r.data = { get handle() { log.push('d2'); return d.handle; }, type: d.type, size: d.size }; return r; }; b3[kC] = function () { log.push('h3'); return orig.call(this); }; const [c1, c2] = SC([b1, b2]); return [c1.size, c2.size];",
  ],
  [
    'host-deserialize-null',
    "const b = new Blob(['a']); const kD = Object.getOwnPropertySymbols(Blob.prototype).find((s) => s.description === 'messaging_deserialize_symbol'); const orig = Blob.prototype[kD]; Blob.prototype[kD] = null; try { return SC(b).size; } finally { Blob.prototype[kD] = orig; }",
  ],
  ['cycle-array-direct', 'const a = []; a[0] = a; const c = SC(a); return [c[0] === c, c.length];'],
  [
    'cycle-map-key-direct',
    'const m = new Map(); m.set(m, 1); const c = SC(m); return [c.has(c), c.get(c)];',
  ],
  [
    'cycle-map-value-direct',
    'const m = new Map(); m.set(1, m); const c = SC(m); return c.get(1) === c;',
  ],
  ['cycle-set-direct', 'const s = new Set(); s.add(s); const c = SC(s); return c.has(c);'],
  [
    'datacloneerror-identity',
    'try { SC(() => {}); return "no"; } catch (e) { return [e instanceof DOMException, e.constructor === globalThis.DOMException, Object.getPrototypeOf(e) === DOMException.prototype, e.name, e.code]; }',
  ],
  [
    'error-name-mutates-message-cause',
    "const e = new Error('orig', { cause: 'origCause' }); Object.defineProperty(e, 'name', { get() { log.push('name'); e.message = 'newMsg'; e.cause = 'newCause'; return 'TypeError'; } }); return SC(e);",
  ],
  [
    'error-stack-mutates-cause',
    "const e = new Error('orig', { cause: 'origCause' }); Object.defineProperty(e, 'stack', { get() { log.push('stack'); e.cause = 'afterStack'; return 'myStack'; } }); return SC(e);",
  ],
  ['error-message-undefined', 'const e = new Error(); e.message = undefined; return SC(e);'],
  ['error-wasm-compile', "return SC(new WebAssembly.CompileError('wc'));"],
  ['process-env-shared-twice', 'const c = SC([process.env, process.env]); return c[0] === c[1];'],
  [
    'wasm-memory-no-detach',
    'const m = new WebAssembly.Memory({ initial: 1, maximum: 2 }); const b = m.buffer; const u = new Uint8Array(b); u[0] = 42; try { SC(m); return "ok"; } catch (e) { return [e.name, e.code, b.byteLength, b === m.buffer, u.byteLength, new Uint8Array(m.buffer)[0]]; }',
  ],
  [
    'wasm-memory-twice-no-detach',
    'const m = new WebAssembly.Memory({ initial: 1, maximum: 2 }); const b = m.buffer; const u = new Uint8Array(b); u[0] = 42; try { SC({ a: u, m1: m, m2: m }); return "ok"; } catch (e) { return [e.name, e.code, b.byteLength, b === m.buffer, u.byteLength, u[0]]; }',
  ],
  [
    'wasm-memory-shared-no-detach',
    'const m = new WebAssembly.Memory({ initial: 1, maximum: 2, shared: true }); const b = m.buffer; const u = new Uint8Array(b); u[0] = 42; try { const c = SC(m); return ["ok", c instanceof WebAssembly.Memory, b.byteLength, b === m.buffer, u[0]]; } catch (e) { return [e.name, e.feature || null, b.byteLength, b === m.buffer, u[0]]; }',
  ],
  [
    'rab-view-tracking-no-mutation',
    'const b1 = new ArrayBuffer(8, { maxByteLength: 16 }); const u1 = new Uint8Array(b1); u1.set([1, 2, 3, 4, 5, 6, 7, 8]); const v1 = new Int32Array(b1); const b2 = new ArrayBuffer(8, { maxByteLength: 8 }); const u2 = new Uint8Array(b2); u2.set([9, 10, 11, 12, 13, 14, 15, 16]); const v2 = new Int32Array(b2); const v2f = new Int32Array(b2, 0, 2); const c = SC([v1, v2, v2f]); try { SC({ v2, bad() {} }); } catch {} return [Array.from(u1), b1.byteLength, Array.from(u2), b2.byteLength, c.map((x) => x.byteLength)];',
  ],
  [
    'domexception-own-keys-and-set',
    "const e = new DOMException('dm', 'AbortError'); const set = Reflect.set(e, 'message', 'x'); return [Reflect.ownKeys(e).map(String), set, e.message, e.stack.split('\\n')[0]];",
  ],
  [
    'domexception-proto-descriptors',
    "const desc = (o, k) => { const d = Object.getOwnPropertyDescriptor(o, k); return d && [d.enumerable, d.configurable, typeof d.get, typeof d.set, d.get && d.get.name, d.value]; }; const invalid = ['name', 'message', 'code'].map((k) => { try { Object.getOwnPropertyDescriptor(DOMException.prototype, k).get.call({}); return 'ok'; } catch (e) { return [e.name, e.code, e.message]; } }); return [desc(DOMException.prototype, 'name'), desc(DOMException.prototype, 'message'), desc(DOMException.prototype, 'code'), desc(DOMException.prototype, Symbol.toStringTag), desc(DOMException.prototype, 'INDEX_SIZE_ERR'), desc(DOMException.prototype, 'DATA_CLONE_ERR'), desc(DOMException, 'INDEX_SIZE_ERR'), desc(DOMException, 'DATA_CLONE_ERR'), invalid];",
  ],
  [
    'domexception-shadowed-message-clone',
    "const d = new DOMException('orig', 'DataCloneError'); Object.defineProperty(d, 'message', { value: 'shadowed', writable: true, configurable: true, enumerable: true }); Object.defineProperty(d, 'name', { value: 'ShadowName', writable: true, configurable: true, enumerable: true }); const c = SC(d); return [c.message, c.name, c.code, Reflect.ownKeys(c).map(String), c.stack.split('\\n')[0]];",
  ],
  [
    'domexception-deleted-stack-clone',
    "const d = new DOMException('m', 'AbortError'); delete d.stack; const c = SC(d); return [Reflect.ownKeys(c).map(String), c.stack, typeof Object.getOwnPropertyDescriptor(c, 'stack')?.get];",
  ],
  [
    'domexception-stack-getter-clone',
    "const d = new DOMException('m', 'NotFoundError'); Object.defineProperty(d, 'stack', { get() { log.push('stack'); return 'custom-stack'; }, configurable: true }); const c = SC(d); return [c.stack, typeof Object.getOwnPropertyDescriptor(c, 'stack')?.get];",
  ],
  ['domexception-proxy-describe', "return SC(new Proxy(new DOMException('m', 'AbortError'), {}));"],
  [
    'domexception-options-form-and-clone',
    "const d = new DOMException('msg', { name: 'AbortError', cause: 7 }); const c = SC(d); const cd = Object.getOwnPropertyDescriptor(d, 'cause'); const dEmpty = new DOMException('m', {}); const dBox = new DOMException('m', new String('AbortError')); const dNull = new DOMException('m', null); const dUndef = new DOMException('m', undefined); const inh = Object.create({ name: 'SyntaxError', cause: 9 }); const dInh = new DOMException('m', inh); return [d.name, d.code, d.message, d.cause, cd && [cd.value, cd.writable, cd.enumerable, cd.configurable], Reflect.ownKeys(d).map(String), c.name, c.code, c.message, 'cause' in c, Reflect.ownKeys(c).map(String), [dEmpty.name, dEmpty.code], [dBox.name, dBox.code], [dNull.name, dNull.code], [dUndef.name, dUndef.code], [dInh.name, dInh.code, dInh.cause]];",
  ],
  [
    'domexception-options-getter-order',
    "const msg = { toString() { log.push('msg'); return 'M'; } }; const nameObj = { toString() { log.push('name-str'); return 'AbortError'; } }; const proto = { get cause() { log.push('inh-cause'); return 42; } }; const opts = Object.create(proto); Object.defineProperty(opts, 'name', { get() { log.push('opt-name'); return nameObj; }, enumerable: true }); const d = new DOMException(msg, opts); return [d.message, d.name, d.code, d.cause];",
  ],
  [
    'domexception-symbol-args',
    "const run = (f) => { try { f(); return 'ok'; } catch (e) { return [e.name, e.message]; } }; return [run(() => new DOMException(Symbol('m'))), run(() => new DOMException('m', Symbol('n'))), run(() => new DOMException('m', { name: Symbol('n') }))];",
  ],
  [
    'domexception-all-25-names-and-constants',
    "const table = [['IndexSizeError','INDEX_SIZE_ERR',1],['DOMStringSizeError','DOMSTRING_SIZE_ERR',2],['HierarchyRequestError','HIERARCHY_REQUEST_ERR',3],['WrongDocumentError','WRONG_DOCUMENT_ERR',4],['InvalidCharacterError','INVALID_CHARACTER_ERR',5],['NoDataAllowedError','NO_DATA_ALLOWED_ERR',6],['NoModificationAllowedError','NO_MODIFICATION_ALLOWED_ERR',7],['NotFoundError','NOT_FOUND_ERR',8],['NotSupportedError','NOT_SUPPORTED_ERR',9],['InUseAttributeError','INUSE_ATTRIBUTE_ERR',10],['InvalidStateError','INVALID_STATE_ERR',11],['SyntaxError','SYNTAX_ERR',12],['InvalidModificationError','INVALID_MODIFICATION_ERR',13],['NamespaceError','NAMESPACE_ERR',14],['InvalidAccessError','INVALID_ACCESS_ERR',15],['ValidationError','VALIDATION_ERR',16],['TypeMismatchError','TYPE_MISMATCH_ERR',17],['SecurityError','SECURITY_ERR',18],['NetworkError','NETWORK_ERR',19],['AbortError','ABORT_ERR',20],['URLMismatchError','URL_MISMATCH_ERR',21],['QuotaExceededError','QUOTA_EXCEEDED_ERR',22],['TimeoutError','TIMEOUT_ERR',23],['InvalidNodeTypeError','INVALID_NODE_TYPE_ERR',24],['DataCloneError','DATA_CLONE_ERR',25]]; const codes = table.map(([n, c]) => [n, new DOMException('x', n).code, DOMException[c], DOMException.prototype[c], Object.getOwnPropertyDescriptor(DOMException, c).writable, Object.getOwnPropertyDescriptor(DOMException, c).enumerable, Object.getOwnPropertyDescriptor(DOMException, c).configurable]); const unknown = ['UnknownError', 'constructor', '__proto__', ''].map((n) => [n, new DOMException('x', n).code]); return [codes, unknown];",
  ],
  [
    'domexception-ctor-proto-subclass-and-invalid-this',
    "class SubDE extends DOMException {} const s = new SubDE('sm', { name: 'AbortError', cause: 3 }); const cs = SC(s); const invalid = [{}, new Error('x'), DOMException.prototype, null, 1].map((recv) => ['name', 'message', 'code'].map((k) => { try { Object.getOwnPropertyDescriptor(DOMException.prototype, k).get.call(recv); return 'ok'; } catch (e) { const md = Object.getOwnPropertyDescriptor(e, 'message'); const td = Object.getOwnPropertyDescriptor(e, 'toString'); const cd = Object.getOwnPropertyDescriptor(e, 'code'); return [e.name, e.code, e.message, String(e), Reflect.ownKeys(e).map(String), [md.enumerable, md.writable, md.configurable], [td.enumerable, td.writable, td.configurable], [cd.enumerable, cd.writable, cd.configurable]]; } })); return [Object.getPrototypeOf(DOMException) === Function.prototype, 'captureStackTrace' in DOMException, Object.getPrototypeOf(DOMException.prototype) === Error.prototype, Error.isError(new DOMException()), s instanceof SubDE, s instanceof DOMException, s instanceof Error, Object.getPrototypeOf(s) === SubDE.prototype, Error.isError(s), s.name, s.code, s.cause, Object.getPrototypeOf(cs) === DOMException.prototype, invalid];",
  ],
  [
    'sab-own-prop-and-proto',
    "const s = new SharedArrayBuffer(4); s.extra = 1; const p = Object.create(SharedArrayBuffer.prototype); Object.setPrototypeOf(s, p); const c = SC(s); return [c === s, 'extra' in c, Object.getPrototypeOf(c) === SharedArrayBuffer.prototype];",
  ],
  [
    'gsab-view-post-grow-tracking',
    'const g = new SharedArrayBuffer(4, { maxByteLength: 16 }); const vt = new Uint8Array(g); const vf = new Uint8Array(g, 0, 4); const dt = new DataView(g); const df = new DataView(g, 0, 4); const c = SC([vt, vf, dt, df]); g.grow(12); return c.map((x) => x.byteLength);',
  ],
  [
    'holey-filled-then-prop-added',
    "const a = [1, , 3]; a[1] = 2; a[0] = { get x() { log.push('x'); a.extra = 7; return 1; } }; const c = SC(a); return [Object.keys(c), c.extra];",
  ],
  [
    'dict-elements-redefined-then-prop-added',
    "const a = [{ get x() { log.push('x'); a.extra = 7; return 1; } }, 2]; Object.defineProperty(a, 1, { get() { return 2; }, configurable: true }); Object.defineProperty(a, 1, { value: 2, writable: true, configurable: true, enumerable: true }); const c = SC(a); return [Object.keys(c), c.extra];",
  ],
  [
    'dense-array-getter-adds-prop',
    "const a = [{ get x() { log.push('x'); a.extra = 7; return 1; } }, 2]; const c = SC(a); return [Object.keys(c), c.extra];",
  ],
  [
    'sparse-array-getter-adds-prop',
    "const a = [{ get x() { log.push('x'); a.extra = 7; return 1; } }, , 3]; const c = SC(a); return [Object.keys(c), c.extra];",
  ],
  [
    'intrinsic-uncloneable-no-detach',
    "const items = [['ds', new DisposableStack()], ['ads', new AsyncDisposableStack()], ['tag', new WebAssembly.Tag({ parameters: ['i32'] })], ['jstag', WebAssembly.JSTag], ['exc', new WebAssembly.Exception(new WebAssembly.Tag({ parameters: ['i32'] }), [42])], ['wrap-iter', Iterator.from({ next() { return { done: true }; } })]]; return items.map(([label, val]) => { const b = new ArrayBuffer(4); new Uint8Array(b)[0] = 77; try { SC({ val, b }, { transfer: [b] }); return [label, 'ok', b.detached]; } catch (e) { return [label, e.name, e.code, e.message, b.detached, b.byteLength, new Uint8Array(b)[0]]; } });",
  ],
  [
    'pollute-object-proto-value',
    "const o = { get x() { log.push('ox'); return 1; } }; const a = [{ get x() { log.push('ax'); return 2; } }]; const e = new Error('orig'); Object.defineProperty(e, 'message', { get() { log.push('em'); return 'gm'; }, configurable: true }); Object.defineProperty(e, 'cause', { get() { log.push('ec'); return 'gc'; }, configurable: true }); const pObj = Object.create(null); Object.defineProperty(pObj, 'toString', { get() { log.push('pt'); return Object.prototype.toString; }, configurable: true }); Object.defineProperty(Object.prototype, 'value', { value: 42, configurable: true, writable: true }); try { let pErr; try { SC(new Proxy(pObj, {})); } catch (err) { pErr = [err.name, err.message]; } return [SC(o), SC(a), SC(e), pErr]; } finally { delete Object.prototype.value; }",
  ],
  [
    'pollute-object-proto-value-getter',
    "Object.defineProperty(Object.prototype, 'value', { get() { log.push('proto-val'); return 99; }, configurable: true }); try { const o = { get x() { log.push('ox'); return 1; } }; return SC(o); } finally { delete Object.prototype.value; }",
  ],
  [
    'pollute-array-proto-iterator',
    'const orig = Array.prototype[Symbol.iterator]; let calls = 0; Array.prototype[Symbol.iterator] = function (...args) { calls++; return orig.apply(this, args); }; try { const c = SC({ a: 1, b: [2, { c: 3 }] }); return [calls, c]; } finally { Array.prototype[Symbol.iterator] = orig; }',
  ],
  [
    'filehandle-transfer-validation',
    "const fh = await require('node:fs').promises.open(tmpFile()); const run = (label, fn) => { const b = new ArrayBuffer(4); new Uint8Array(b)[0] = 77; try { fn(b); return [label, 'ok', b.detached, fh.fd !== -1]; } catch (e) { return [label, e.name, e.code, e.message, b.detached, b.detached ? -1 : new Uint8Array(b)[0], fh.fd !== -1]; } }; try { const r = [run('dup-fh', () => SC(fh, { transfer: [fh, fh] })), run('fh-invalid', () => SC(fh, { transfer: [fh, {}] })), run('b-fh-dup-b', (b) => SC([b, fh], { transfer: [b, fh, b] })), run('fh-uncloneable', (b) => SC([fh, () => {}], { transfer: [b, fh] })), run('getter-throws', (b) => SC({ get a() { log.push('g'); throw new Error('boom'); } }, { transfer: [b, fh] }))]; return r; } finally { if (fh.fd !== -1) await fh.close(); }",
  ],
  [
    'filehandle-transfer-closed',
    "const f = tmpFile(); const run = async (label, fn) => { const fh = await require('node:fs').promises.open(f); await fh.close(); const b = new ArrayBuffer(4); new Uint8Array(b)[0] = 77; try { fn(fh, b); return [label, 'ok', b.detached]; } catch (e) { return [label, e.name, e.code, e.message, b.detached, b.detached ? -1 : new Uint8Array(b)[0]]; } }; return [await run('closed-val-1', (fh) => SC(1, { transfer: [fh] })), await run('closed-val-fh', (fh) => SC(fh, { transfer: [fh] })), await run('closed-dup', (fh) => SC(1, { transfer: [fh, fh] })), await run('closed-invalid', (fh) => SC(1, { transfer: [fh, {}] })), await run('closed-uncloneable', (fh) => SC(() => {}, { transfer: [fh] })), await run('closed-after-buf', (fh, b) => SC([b, fh], { transfer: [b, fh] }))];",
  ],
  [
    'filehandle-transfer-untransferable',
    "const fh = await require('node:fs').promises.open(tmpFile()); try { WT.markAsUntransferable(fh); return SC(fh, { transfer: [fh] }); } finally { if (fh.fd !== -1) await fh.close(); }",
  ],
  [
    'filehandle-transfer-open-atomic-buf',
    "const fh = await require('node:fs').promises.open(tmpFile()); const b = new ArrayBuffer(4); new Uint8Array(b)[0] = 77; try { const [cb, cfh] = SC([b, fh], { transfer: [b, fh] }); await cfh.close(); return ['ok', cb.byteLength, b.detached, fh.fd]; } catch (e) { return ['err', e.name, e.feature || null, b.detached, b.byteLength, new Uint8Array(b)[0], fh.fd !== -1]; } finally { if (fh.fd !== -1) await fh.close(); }",
  ],
  [
    'host-deserialize-info-coercion',
    "const b = new Blob(['a']); const kC = Object.getOwnPropertySymbols(Blob.prototype).find((s) => s.description === 'messaging_clone_symbol'); const orig = Blob.prototype[kC]; const vals = [['sym', Symbol('x')], ['throw', { toString() { throw new Error('boom'); } }], ['lone', 'a\\udfffb'], ['undef', undefined], ['null', null], ['num', 42]]; return vals.map(([label, iv]) => { b[kC] = function () { const r = orig.call(this); r.deserializeInfo = iv; return r; }; try { SC(b); return [label, 'ok']; } catch (e) { return [label, e.name, e.message]; } finally { delete b[kC]; } });",
  ],
  [
    'host-kdeserialize-lookup-order',
    "const e = new DOMException('m', 'AbortError'); const p = DOMException.prototype; const k = Object.getOwnPropertySymbols(p).find((s) => s.description === 'messaging_deserialize_symbol'); const origDesc = Object.getOwnPropertyDescriptor(p, k); let reads = 0; const b = new ArrayBuffer(2, { maxByteLength: 4 }); e.stack = { b, get v() { b.resize(4); return new Uint8Array(b, 3, 1); } }; Object.defineProperty(p, k, { configurable: true, get() { reads++; return origDesc.value; } }); try { let failErr; try { SC(e); } catch (err) { failErr = [err.name, err.message]; } const readsAfterFail = reads; reads = 0; const ok = SC(new DOMException('m', 'AbortError')); return [failErr, readsAfterFail, ok.name, reads]; } finally { Object.defineProperty(p, k, origDesc); }",
  ],
  [
    'describe-gsab-ta-class-name',
    'const b = new SharedArrayBuffer(4, { maxByteLength: 8 }); return SC(new Proxy(Object.setPrototypeOf(new Uint8Array(b), null), {}));',
  ],
  [
    'describe-iterator-class-names',
    "const iters = [[].values(), new Map().entries(), new Set().values()]; return iters.map((it) => { const p = Object.getPrototypeOf(it); const d = Object.getOwnPropertyDescriptor(p, Symbol.toStringTag); delete p[Symbol.toStringTag]; try { SC(it); return 'ok'; } catch (e) { return [e.name, e.message]; } finally { if (d) Object.defineProperty(p, Symbol.toStringTag, d); } });",
  ],
  [
    'describe-ctor-static-names',
    "function Orig() {} Object.defineProperty(Orig, 'name', { value: 'Renamed' }); const mapDesc = Object.getOwnPropertyDescriptor(Map, 'name'); Object.defineProperty(Map, 'name', { value: 'RenamedMap', configurable: true }); function*GenNoSpace(){} delete GenNoSpace.name; async function*AsyncGen(){} delete AsyncGen.name; class/*c*/ClsComment/*c*/{} delete ClsComment.name; class Base {} const AnonExt = (0, class extends Base {}); const X = class {}; const Y = function() {}; function B() {} const b = B.bind(null); try { return [['orig', new Orig()], ['map', { constructor: Map }], ['gen', { constructor: GenNoSpace }], ['agen', { constructor: AsyncGen }], ['cls', { constructor: ClsComment }], ['anonExt', new AnonExt()], ['inferredCls', new X()], ['inferredFn', new Y()], ['bound', { constructor: b }]].map(([l, o]) => { try { SC(new Proxy(o, {})); return [l, 'ok']; } catch (e) { return [l, e.name, e.message]; } }); } finally { if (mapDesc) Object.defineProperty(Map, 'name', mapDesc); }",
  ],
  [
    'describe-unmasked-native-fns',
    "return [['wasm', WebAssembly], ['compile', WebAssembly.compile], ['proxy', Proxy], ['fnToString', Function.prototype.toString]].map(([l, v]) => { try { SC(v); return [l, 'ok']; } catch (e) { return [l, e.name, e.message]; } });",
  ],
  [
    'inferred-ctor-name-accessor-and-forced',
    "const X = class {}; Object.defineProperty(X, 'name', { get() { log.push('x-name'); return 'a'; }, configurable: true }); const f = (0, function() {}); Object.defineProperty(f, 'name', { value: 'Forced' }); const b = (function Named() {}).bind(null); Object.defineProperty(b, 'name', { value: 'fake' }); return [['inferredAccessor', new X()], ['anonForced', { constructor: f }], ['boundRenamed', { constructor: b }]].map(([l, o]) => { try { SC(new Proxy(o, {})); return [l, 'ok']; } catch (e) { return [l, e.name, e.message]; } });",
  ],
  [
    'seen-rab-view-detached-transfer',
    "const run = (label, mk) => { const b = new ArrayBuffer(8, { maxByteLength: 16 }); const v = mk(b); const other = new ArrayBuffer(1); try { const r = SC([v, { get x() { b.transfer(); return v; } }], { transfer: [b, other] }); return [label, 'ok', r[0].byteLength, b.detached, other.detached]; } catch (e) { return [label, e.name, e.message, b.detached, other.detached]; } }; return [run('u8-track', (b) => new Uint8Array(b)), run('u8-fixed0', (b) => new Uint8Array(b, 0, 0)), run('i32-track', (b) => new Int32Array(b)), run('i32-fixed0', (b) => new Int32Array(b, 0, 0)), run('dv-track', (b) => new DataView(b)), run('dv-fixed0', (b) => new DataView(b, 0, 0))];",
  ],
  [
    'filehandle-transfer-in-use-and-hooks',
    "const f = tmpFile(); const fsP = require('node:fs').promises; const kTL = Object.getOwnPropertySymbols(AbortSignal.prototype).find((s) => s.description === 'messaging_transfer_list_symbol'); const kT = Object.getOwnPropertySymbols(AbortSignal.prototype).find((s) => s.description === 'messaging_transfer_symbol'); const out = []; { const h = await fsP.open(f); const pending = h.stat(); const b = new ArrayBuffer(2); try { SC([b, h], { transfer: [b, h] }); out.push(['stat', 'ok']); } catch (e) { out.push(['stat', e.name, e.code, e.message, b.detached]); } finally { await pending; await h.close(); } } { const h = await fsP.open(f); const cp = h.close(); const b = new ArrayBuffer(2); try { SC([b, h], { transfer: [b, h] }); out.push(['close-pending', 'ok']); } catch (e) { out.push(['close-pending', e.name, e.code, e.message, b.detached]); } finally { await cp; } } { const h = await fsP.open(f); await h.close(); const b = new ArrayBuffer(4); Object.defineProperty(h, kTL, { get() { throw 'boom-tl'; } }); let valRead = false; try { SC({ get v() { valRead = true; return 1; } }, { transfer: [b, h] }); out.push(['kTL-throw', 'ok']); } catch (e) { out.push(['kTL-throw', e, valRead, b.detached]); } } { const h = await fsP.open(f); await h.close(); const b = new ArrayBuffer(4); Object.defineProperty(h, kT, { get() { throw 'boom-t'; } }); let valRead = false; try { SC({ get v() { valRead = true; return 1; } }, { transfer: [b, h] }); out.push(['kT-closed', 'ok']); } catch (e) { out.push(['kT-closed', e, valRead, b.detached]); } } { const h = await fsP.open(f); const b = new ArrayBuffer(4); Object.defineProperty(h, kT, { get() { throw 'boom-t-open'; } }); try { SC(1, { transfer: [b, h] }); out.push(['kT-open', 'ok']); } catch (e) { out.push(['kT-open', e, b.detached]); } finally { await h.close(); } } { const h = await fsP.open(f); await h.close(); const b = new ArrayBuffer(4); const origApply = Reflect.apply; Reflect.apply = () => { throw 'mutated'; }; try { SC(1, { transfer: [b, h] }); out.push(['mut-apply', 'ok']); } catch (e) { out.push(['mut-apply', e.name, e.code, e.message, b.detached]); } finally { Reflect.apply = origApply; } } return out;",
  ],
  [
    'host-deserialize-info-throwing-getter',
    "const kC = Object.getOwnPropertySymbols(Blob.prototype).find((s) => s.description === 'messaging_clone_symbol'); return [['blob', new Blob()], ['file', new File(['a'], 'x.txt')], ['domex', new DOMException('m', 'AbortError')]].map(([l, o]) => { let dataRead = false; o[kC] = () => ({ data: { get x() { dataRead = true; return 1; } }, get deserializeInfo() { throw 'STOP'; } }); try { SC(o); return [l, 'ok', dataRead]; } catch (e) { return [l, e, dataRead]; } });",
  ],
  [
    'host-deserialize-known-internal-module',
    "const b = new Blob(); const kC = Object.getOwnPropertySymbols(Blob.prototype).find((s) => s.description === 'messaging_clone_symbol'); return ['internal/util:Bad', 'internal/worker/js_transferable:Bad', 'internal/nonexistent:Bad'].map((info) => { b[kC] = () => ({ data: {}, deserializeInfo: info }); try { SC(b); return [info, 'ok']; } catch (e) { return [info, e.name, e.message]; } finally { delete b[kC]; } });",
  ],
  [
    'describe-no-regexp-mutation',
    "/(keep)/.exec('keep'); try { SC(new WeakMap()); } catch {} try { SC(new Proxy({}, {})); } catch {} return [RegExp.$1, RegExp.lastMatch];",
  ],
  [
    'describe-ctor-escapes-methods-and-gsab',
    "const fn1 = function \\u0041(){}; const fn2 = class \\u0042{}; const fn3 = Object.getOwnPropertyDescriptor(Map.prototype, 'size').get; const fn4 = ({ hello() {} }).hello; Object.defineProperty(fn4, 'name', { value: 'X' }); const fn5 = ({ async *myGen() {} }).myGen; Object.defineProperty(fn5, 'name', { value: 'Y' }); const ag = (async function* () {})(); Object.defineProperty(ag, Symbol.toStringTag, { value: 123 }); return [['u41', new Proxy({ constructor: fn1 }, {})], ['u42', new Proxy({ constructor: fn2 }, {})], ['getSize', new Proxy({ constructor: fn3 }, {})], ['method', new Proxy({ constructor: fn4 }, {})], ['asyncGenMethod', new Proxy({ constructor: fn5 }, {})], ['asyncGenTagNum', ag]].map(([l, v]) => { try { SC(v); return [l, 'ok']; } catch (e) { return [l, e.name, e.message]; } });",
  ],
  [
    'describe-gsab-view-class-name-observable',
    "const cases = [['u32-5b-track', new SharedArrayBuffer(5, { maxByteLength: 16 }), (b) => new Uint32Array(b)], ['u32-3b-track', new SharedArrayBuffer(3, { maxByteLength: 16 }), (b) => new Uint32Array(b)], ['u32-8b-fixed1', new SharedArrayBuffer(8, { maxByteLength: 16 }), (b) => new Uint32Array(b, 0, 1)], ['u8-2b-fixed1', new SharedArrayBuffer(2, { maxByteLength: 8 }), (b) => new Uint8Array(b, 0, 1)]]; return cases.map(([l, b, mk]) => { const before = b.byteLength; try { SC(new Proxy(Object.setPrototypeOf(mk(b), null), {})); return [l, 'ok', b.byteLength === before]; } catch (e) { return [l, e.name, e.message, b.byteLength === before]; } });",
  ],
  [
    'describe-gsab-view-class-name-at-end',
    "const cases = [['u32-5b-fixed1', new SharedArrayBuffer(5, { maxByteLength: 16 }), (b) => new Uint32Array(b, 0, 1)], ['u32-3b-fixed0', new SharedArrayBuffer(3, { maxByteLength: 16 }), (b) => new Uint32Array(b, 0, 0)]]; return cases.map(([l, b, mk]) => { const before = b.byteLength; try { SC(new Proxy(Object.setPrototypeOf(mk(b), null), {})); return [l, 'ok', b.byteLength === before]; } catch (e) { return [l, e.name, e.message, b.byteLength === before]; } });",
  ],
  [
    'domexception-function-receiver',
    "const p = DOMException.prototype; const kD = Object.getOwnPropertySymbols(p).find((s) => s.description === 'messaging_deserialize_symbol'); const f = () => {}; p[kD].call(f, { name: 'AbortError', message: 'm', stack: 'S' }); return ['name', 'message', 'code'].map((k) => Object.getOwnPropertyDescriptor(p, k).get.call(f));",
  ],
  [
    'process-env-non-string-value',
    'process.env.R3_SC_NUM = 123; process.env.R3_SC_NULL = null; try { const c = SC(process.env); return [typeof c.R3_SC_NUM, c.R3_SC_NUM, typeof c.R3_SC_NULL, c.R3_SC_NULL]; } finally { delete process.env.R3_SC_NUM; delete process.env.R3_SC_NULL; }',
  ],
  [
    'process-env-object-value-coercion',
    "let phase = 'assign'; process.env.R3_SC_OBJ = { toString() { log.push(phase); return phase; } }; try { phase = 'clone-one'; const c1 = SC(process.env); phase = 'clone-two'; const c2 = SC(process.env); return [typeof c1.R3_SC_OBJ, typeof c2.R3_SC_OBJ]; } finally { delete process.env.R3_SC_OBJ; }",
  ],
  [
    'process-env-assignment-semantics',
    "process.env.__proto__ = 'value'; const protoRes = [Object.hasOwn(process.env, '__proto__'), Object.hasOwn(SC(process.env), '__proto__')]; delete process.env.__proto__; process.env.R5_SC_SET = 'yes'; let setCalls = 0; Object.defineProperty(Object.prototype, 'R5_SC_SET', { configurable: true, set() { setCalls++; } }); let setRes; try { const c = SC(process.env); setRes = [Object.hasOwn(c, 'R5_SC_SET'), setCalls]; } finally { delete Object.prototype.R5_SC_SET; delete process.env.R5_SC_SET; } process.env.R5_SC_RO = 'yes'; Object.defineProperty(Object.prototype, 'R5_SC_RO', { value: 1, writable: false, configurable: true }); let roRes; try { const c = SC(process.env); roRes = [Object.hasOwn(c, 'R5_SC_RO'), c.R5_SC_RO]; } finally { delete Object.prototype.R5_SC_RO; delete process.env.R5_SC_RO; } return [protoRes, setRes, roRes];",
  ],
  [
    'filehandle-transfer-nested-list',
    "const f = tmpFile(); const fsP = require('node:fs').promises; const kL = Object.getOwnPropertySymbols(AbortSignal.prototype).find((s) => s.description === 'messaging_transfer_list_symbol'); const kT = Object.getOwnPropertySymbols(AbortSignal.prototype).find((s) => s.description === 'messaging_transfer_symbol'); const openClosed = async () => { const h = await fsP.open(f); await h.close(); return h; }; const out = []; { const h = await openClosed(); const b = new ArrayBuffer(2); new Uint8Array(b)[0] = 19; h[kL] = () => [h]; const l = []; try { SC({ get val() { l.push('val'); return h; } }, { transfer: [b, h] }); out.push(['self', 'ok']); } catch (e) { out.push(['self', e.name, e.message, l, b.detached, b.detached ? -1 : new Uint8Array(b)[0]]); } } { const h = await openClosed(); const b = new ArrayBuffer(2); h[kL] = () => { throw 'list'; }; try { SC(0, { transfer: [b, h, {}] }); out.push(['invalid-after', 'ok']); } catch (e) { out.push(['invalid-after', e && e.name, e && e.message, b.detached]); } } { const h = await openClosed(); const b = new ArrayBuffer(2); h[kL] = () => { throw 'list'; }; try { SC(0, { transfer: [b, h, h] }); out.push(['dup-after', 'ok']); } catch (e) { out.push(['dup-after', e && e.name, e && e.message, b.detached]); } } { const h = await openClosed(); const b = new ArrayBuffer(2); new Uint8Array(b)[0] = 19; h[kL] = () => { const a = [1]; Object.defineProperty(a, 0, { get() { throw 'idx-boom'; } }); return a; }; const l = []; try { SC({ get val() { l.push('val'); return h; } }, { transfer: [b, h] }); out.push(['throw-idx', 'ok']); } catch (e) { out.push(['throw-idx', e, l, b.detached, b.detached ? -1 : new Uint8Array(b)[0]]); } } { const h1 = await openClosed(); const h2 = await openClosed(); const n = await openClosed(); const b = new ArrayBuffer(2); const l = []; h1[kL] = () => { l.push('L1'); return [n]; }; h2[kL] = () => { l.push('L2'); return []; }; n[kL] = () => { l.push('Ln'); return []; }; h1[kT] = () => { l.push('T1'); return { data: { name: 'E1', message: 'm1' }, deserializeInfo: 'internal/worker/clone_dom_exception:DOMException' }; }; h2[kT] = () => { l.push('T2'); return { data: { name: 'E2', message: 'm2' }, deserializeInfo: 'internal/worker/clone_dom_exception:DOMException' }; }; n[kT] = () => { l.push('Tn'); return { data: { name: 'En', message: 'mn' }, deserializeInfo: 'internal/worker/clone_dom_exception:DOMException' }; }; const r = SC({ get val() { l.push('val'); return [h1, n, h2]; } }, { transfer: [b, h1, h2] }); out.push(['bfs-valid', l, b.detached, r.val.map((x) => [x instanceof DOMException, x.name, x.message])]); } { const h = await openClosed(); const h2 = await openClosed(); const b = new ArrayBuffer(2); new Uint8Array(b)[0] = 19; h[kL] = () => [h2]; try { SC(0, { transfer: [b, h, h2] }); out.push(['dup-explicit', 'ok']); } catch (e) { out.push(['dup-explicit', e.name, e.message, b.detached, b.detached ? -1 : new Uint8Array(b)[0]]); } } { const h = await openClosed(); const n = await openClosed(); const b = new ArrayBuffer(2); new Uint8Array(b)[0] = 19; h[kL] = () => [n, n]; try { SC(0, { transfer: [b, h] }); out.push(['dup-nested', 'ok']); } catch (e) { out.push(['dup-nested', e.name, e.message, b.detached, b.detached ? -1 : new Uint8Array(b)[0]]); } } { const h = await openClosed(); const b = new ArrayBuffer(2); const extra = new ArrayBuffer(2); h[kL] = () => [1, {}, extra]; h[kT] = () => ({ data: { name: 'Ok', message: 'ok' }, deserializeInfo: 'internal/worker/clone_dom_exception:DOMException' }); const r = SC([h, extra], { transfer: [b, h] }); out.push(['non-host-ignored', b.detached, extra.detached, r[0].message, r[1].byteLength]); } return out;",
  ],
  [
    'filehandle-transfer-custom-records',
    "const f = tmpFile(); const fsP = require('node:fs').promises; const kL = Object.getOwnPropertySymbols(AbortSignal.prototype).find((s) => s.description === 'messaging_transfer_list_symbol'); const kT = Object.getOwnPropertySymbols(AbortSignal.prototype).find((s) => s.description === 'messaging_transfer_symbol'); const kC = Object.getOwnPropertySymbols(Blob.prototype).find((s) => s.description === 'messaging_clone_symbol'); const kD = Object.getOwnPropertySymbols(DOMException.prototype).find((s) => s.description === 'messaging_deserialize_symbol'); const openClosed = async () => { const h = await fsP.open(f); await h.close(); h[kL] = () => []; return h; }; const out = []; { const h = await openClosed(); const b = new ArrayBuffer(2); h[kT] = () => ({ data: { name: 'Test', message: 'msg' }, deserializeInfo: 'internal/worker/clone_dom_exception:DOMException' }); const r = SC([h, h], { transfer: [b, h] }); out.push(['valid-closed', r[0] === r[1], r[0] instanceof DOMException, r[0].name, r[0].message, b.detached]); } { const h = await fsP.open(f); const b = new ArrayBuffer(2); h[kL] = () => []; h[kT] = () => ({ data: { name: 'Open', message: 'open-msg' }, deserializeInfo: 'internal/worker/clone_dom_exception:DOMException' }); try { const r = SC(h, { transfer: [b, h] }); out.push(['valid-open', r instanceof DOMException, r.name, r.message, b.detached]); } finally { await h.close(); } } for (const [lbl, setup] of [['non-fn', (h) => { h[kT] = null; }], ['ret-null', (h) => { h[kT] = () => null; }], ['ret-undef', (h) => { h[kT] = () => undefined; }]]) { const h = await openClosed(); const b = new ArrayBuffer(2); setup(h); const r = SC({ val: h }, { transfer: [b, h] }); out.push([lbl, r === undefined, b.detached]); } { const h = await openClosed(); const b = new ArrayBuffer(2); h[kT] = () => ({ get data() { throw 'data-boom'; }, get deserializeInfo() { throw 'info-boom'; } }); try { SC(h, { transfer: [b, h] }); out.push(['throw-data', 'ok']); } catch (e) { out.push(['throw-data', e, b.detached]); } } { const h = await openClosed(); const b = new ArrayBuffer(2); let inner = false; h[kT] = () => ({ data: { get x() { inner = true; return 1; } }, get deserializeInfo() { throw 'info-boom'; } }); try { SC(h, { transfer: [b, h] }); out.push(['throw-info', 'ok']); } catch (e) { out.push(['throw-info', e, inner, b.detached]); } } { const h = await openClosed(); const b = new ArrayBuffer(2); h[kT] = () => ({ data: {}, deserializeInfo: 'missing:X' }); try { SC(1, { transfer: [b, h] }); out.push(['unknown-mod', 'ok']); } catch (e) { out.push(['unknown-mod', e.name, e.message, b.detached]); } } { const h1 = await openClosed(); const h2 = await openClosed(); const bl = new Blob(['a']); const l = []; const origBK = Blob.prototype[kC]; bl[kC] = function () { l.push('K-blob'); return origBK.call(this); }; h1[kT] = () => { l.push('T1'); return { data: { name: 'E1', message: 'm1' }, deserializeInfo: 'internal/worker/clone_dom_exception:DOMException' }; }; h2[kT] = () => { l.push('T2'); return { data: { name: 'E2', message: 'm2' }, deserializeInfo: 'internal/worker/clone_dom_exception:DOMException' }; }; const origDD = DOMException.prototype[kD]; DOMException.prototype[kD] = function (d) { l.push('D-' + d.name); return origDD.call(this, d); }; try { const r = SC([bl, h2, h1], { transfer: [h1, h2] }); out.push(['multi-order', l, r[0] instanceof Blob, r[1].name, r[2].name]); } finally { DOMException.prototype[kD] = origDD; } } { const h = await openClosed(); Object.setPrototypeOf(h, null); try { SC(0, { transfer: [h, h] }); out.push(['dup-null', 'ok']); } catch (e) { out.push(['dup-null', e.name, e.message]); } } { const h = await openClosed(); Object.setPrototypeOf(h, { constructor: function Foo() {} }); try { SC(0, { transfer: [h, h] }); out.push(['dup-foo', 'ok']); } catch (e) { out.push(['dup-foo', e.name, e.message]); } } return out;",
  ],
  [
    'filehandle-transfer-krefs-and-read',
    "const f = tmpFile(); const fsP = require('node:fs').promises; const out = []; { const h = await fsP.open(f); await h.close(); const refs = Object.getOwnPropertySymbols(h).find((s) => s.description === 'kRefs'); const b = new ArrayBuffer(2); const l = []; Object.defineProperty(h, refs, { get() { l.push('refs'); throw 'refs-boom'; } }); try { SC({ get x() { l.push('val'); return 1; } }, { transfer: [b, h] }); out.push(['krefs-order', 'ok']); } catch (e) { out.push(['krefs-order', e, l, b.detached]); } } { const h = await fsP.open(f); await h.close(); const refs = Object.getOwnPropertySymbols(h).find((s) => s.description === 'kRefs'); const b = new ArrayBuffer(2); const l = []; Object.defineProperty(h, refs, { get() { l.push('refs'); throw 'refs-boom'; } }); try { SC(0, { transfer: [b, h, {}] }); out.push(['krefs-invalid-list', 'ok']); } catch (e) { out.push(['krefs-invalid-list', e.name, e.message, l, b.detached]); } } { const h = await fsP.open(f); const rbuf = Buffer.alloc(1); const p = h.read(rbuf, 0, 1, 0); const b = new ArrayBuffer(2); try { SC([b, h], { transfer: [b, h] }); out.push(['pending-read', 'ok']); } catch (e) { out.push(['pending-read', e.name, e.code, e.message, b.detached]); } finally { await p; await h.close(); } } return out;",
  ],
  [
    'replaceable-globals-clone',
    "const out = []; const origBool = globalThis.Boolean; globalThis.Boolean = () => { throw 'bool-hit'; }; try { const b = new ArrayBuffer(2); const c = SC(new Uint16Array(2), { transfer: [b] }); out.push(['bool', c.length, b.detached]); } finally { globalThis.Boolean = origBool; } const origSym = globalThis.Symbol; globalThis.Symbol = undefined; try { const c = SC({ x: 1 }); out.push(['sym', c.x]); } finally { globalThis.Symbol = origSym; } const origGDesc = Object.getOwnPropertyDescriptor(globalThis, 'globalThis'); const origG = globalThis; let gReads = 0; Object.defineProperty(origG, 'globalThis', { configurable: true, get() { gReads++; return origG; } }); try { const c = SC({ a: 1, b: new Uint8Array([3, 4]) }); out.push(['globalThis', gReads, c.a, Array.from(c.b)]); } finally { Object.defineProperty(origG, 'globalThis', origGDesc); } return out;",
  ],
  [
    'host-deserialize-real-modules',
    "const kC = Object.getOwnPropertySymbols(Blob.prototype).find((s) => s.description === 'messaging_clone_symbol'); const out = []; { const b = new Blob(['xyz']); const orig = b[kC]; b[kC] = function () { return { ...orig.call(this), deserializeInfo: 'buffer:Blob' }; }; out.push(['buffer:Blob', SC(b).size]); } const b = new Blob(); for (const info of ['buffer:Bad', 'fs:Bad', 'internal/url:URL', 'internal/abort_controller:Bad', 'internal/event_target:Bad', 'internal/fs/promises:Bad', 'internal/buffer:Bad', 'internal/worker/io:Bad', 'internal/nonexistent:Bad']) { b[kC] = () => ({ data: {}, deserializeInfo: info }); try { SC(b); out.push([info, 'ok']); } catch (e) { out.push([info, e.name, e.message]); } } return out;",
  ],
  [
    'describe-ctor-strings-computed-ws-keywords',
    "const fStr = ({ 'abc'() {} }).abc; const fComp = ({ ['x']() {} }).x; const fCompGet = Object.getOwnPropertyDescriptor({ get ['x']() {} }, 'x').get; const fStrGet = Object.getOwnPropertyDescriptor({ get 'x'() {} }, 'x').get; const fWs2003 = eval('(function\\u2003Space(){})'); const fWs3000 = eval('(function\\u3000Ideog(){})'); const fNum = ({ 42() {} })[42]; const fHex = ({ 0x10() {} })[16]; const fKwFn = ({ function() {} }).function; Object.defineProperty(fKwFn, 'name', { value: 'changed' }); const fKwCls = ({ class() {} }).class; Object.defineProperty(fKwCls, 'name', { value: 'changed' }); const fMatch = RegExp.prototype[Symbol.match]; const dMatch = Object.getOwnPropertyDescriptor(fMatch, 'name'); const fSpec = Object.getOwnPropertyDescriptor(RegExp, Symbol.species).get; const dSpec = Object.getOwnPropertyDescriptor(fSpec, 'name'); Object.defineProperty(fMatch, 'name', { value: 'changed', configurable: true }); Object.defineProperty(fSpec, 'name', { value: 'changed', configurable: true }); try { return [['str', fStr], ['comp', fComp], ['compGet', fCompGet], ['strGet', fStrGet], ['ws2003', fWs2003], ['ws3000', fWs3000], ['num', fNum], ['hex', fHex], ['kwFn', fKwFn], ['kwCls', fKwCls], ['symMatch', fMatch], ['symSpec', fSpec]].map(([l, fn]) => { try { SC(new Proxy({ constructor: fn }, {})); return [l, 'ok']; } catch (e) { return [l, e.name, e.message]; } }); } finally { Object.defineProperty(fMatch, 'name', dMatch); Object.defineProperty(fSpec, 'name', dSpec); }",
  ],
  [
    'globalthis-replace-untransferable',
    "const g = globalThis; const origDesc = Object.getOwnPropertyDescriptor(g, 'globalThis'); const b = new ArrayBuffer(2); new Uint8Array(b)[0] = 33; WT.markAsUntransferable(b); const out = []; g.globalThis = {}; try { const vis = WT.isMarkedAsUntransferable(b); let res; try { SC(b, { transfer: [b] }); res = ['ok', b.detached]; } catch (e) { res = [e.name, e.message, b.detached, b.detached ? -1 : new Uint8Array(b)[0]]; } out.push(['replaced', vis, res]); } finally { Object.defineProperty(g, 'globalThis', origDesc); } const b2 = new ArrayBuffer(2); let hits = 0; Object.defineProperty(g, 'globalThis', { configurable: true, get() { hits++; throw 'g-boom'; } }); try { WT.markAsUntransferable(b2); const vis2 = WT.isMarkedAsUntransferable(b2); let res2; try { SC(b2, { transfer: [b2] }); res2 = 'ok'; } catch (e) { res2 = [e.name, b2.detached]; } out.push(['throwing-getter', hits, vis2, res2]); } finally { Object.defineProperty(g, 'globalThis', origDesc); } return out;",
  ],
  [
    'filehandle-transfer-nested-hosts-and-proxy',
    "const f = tmpFile(); const fsP = require('node:fs').promises; const kL = Object.getOwnPropertySymbols(AbortSignal.prototype).find((s) => s.description === 'messaging_transfer_list_symbol'); const kT = Object.getOwnPropertySymbols(AbortSignal.prototype).find((s) => s.description === 'messaging_transfer_symbol'); const openClosed = async () => { const h = await fsP.open(f); await h.close(); h[kT] = () => ({ data: { name: 'Ok', message: 'ok' }, deserializeInfo: 'internal/worker/clone_dom_exception:DOMException' }); return h; }; const out = []; { const h = await openClosed(); const b = new ArrayBuffer(2); new Uint8Array(b)[0] = 19; const bl = new Blob(['a']); h[kL] = () => [bl, bl]; try { SC(h, { transfer: [b, h] }); out.push(['dup-blob', 'ok']); } catch (e) { out.push(['dup-blob', e.name, e.message, b.detached, b.detached ? -1 : new Uint8Array(b)[0]]); } } for (const [lbl, mk] of [['blob', () => new Blob(['a'])], ['domex', () => new DOMException('m')], ['file', () => new File([], 'x')], ['url', () => new URL('https://a.test/')]]) { const h = await openClosed(); const b = new ArrayBuffer(2); h[kL] = () => [mk()]; const r = SC(h, { transfer: [b, h] }); out.push(['nested-' + lbl, r === undefined, b.detached]); } { const h = await openClosed(); const b = new ArrayBuffer(2); new Uint8Array(b)[0] = 19; const bl = new Blob(['a']); bl[kL] = () => { throw 'blob-tl'; }; h[kL] = () => [bl]; try { SC(h, { transfer: [b, h] }); out.push(['blob-throw-tl', 'ok']); } catch (e) { out.push(['blob-throw-tl', e, b.detached, b.detached ? -1 : new Uint8Array(b)[0]]); } } { const h = await openClosed(); const b = new ArrayBuffer(2); const bl = new Blob(['a']); let blobTHit = false; bl[kT] = () => { blobTHit = true; return { data: { name: 'FromBlob', message: 'bm' }, deserializeInfo: 'internal/worker/clone_dom_exception:DOMException' }; }; h[kL] = () => [bl]; const r = SC([h, bl], { transfer: [b, h] }); out.push(['blob-custom-t', blobTHit, r[0].name, r[1] instanceof Blob, b.detached]); } { const h = await openClosed(); const b = new ArrayBuffer(2); const u = {}; WT.markAsUncloneable(u); h[kL] = () => [u, u]; try { SC(h, { transfer: [b, h] }); out.push(['dup-uncloneable', 'ok']); } catch (e) { out.push(['dup-uncloneable', e.name, e.message, b.detached]); } } { const h = await openClosed(); const n = await openClosed(); let trap = false; h[kL] = () => new Proxy([n], { get(t, k, r) { trap = true; return Reflect.get(t, k, r); } }); try { SC([h, n], { transfer: [h] }); out.push(['proxy-arr', 'ok', trap]); } catch (e) { out.push(['proxy-arr', e.name, e.message, trap]); } } { const h = await openClosed(); const pair = Proxy.revocable([h], {}); pair.revoke(); h[kL] = () => pair.proxy; const r = SC(h, { transfer: [h] }); out.push(['revoked-proxy-arr', r instanceof DOMException, r.name]); } { const h = await openClosed(); const b = new ArrayBuffer(2); new Uint8Array(b)[0] = 19; h[kL] = () => { const a = [0]; Object.defineProperty(a, 0, { get() { a.push(h); return 1; } }); return a; }; try { SC(0, { transfer: [b, h] }); out.push(['append-self', 'ok']); } catch (e) { out.push(['append-self', e.name, e.message, b.detached, b.detached ? -1 : new Uint8Array(b)[0]]); } } { const h = await openClosed(); const b = new ArrayBuffer(2); new Uint8Array(b)[0] = 19; h[kL] = () => { const a = [h, 1]; Object.defineProperty(a, 1, { get() { throw 'idx1-boom'; } }); return a; }; try { SC(0, { transfer: [b, h] }); out.push(['dup-before-throw', 'ok']); } catch (e) { out.push(['dup-before-throw', e, b.detached, b.detached ? -1 : new Uint8Array(b)[0]]); } } return out;",
  ],
  [
    'filehandle-transfer-default-proto-and-krefs',
    "const f = tmpFile(); const fsP = require('node:fs').promises; const kT = Object.getOwnPropertySymbols(AbortSignal.prototype).find((s) => s.description === 'messaging_transfer_symbol'); const out = []; { const h = await fsP.open(f); await h.close(); const refs = Object.getOwnPropertySymbols(h).find((s) => s.description === 'kRefs'); const b = new ArrayBuffer(2); Object.defineProperty(h, refs, { get() { return 0; }, set(v) { throw 'set:' + v; } }); try { SC(0, { transfer: [b, h] }); out.push(['krefs-set-throw', 'ok']); } catch (e) { out.push(['krefs-set-throw', e, b.detached]); } } { const h = await fsP.open(f); await h.close(); const refs = Object.getOwnPropertySymbols(h).find((s) => s.description === 'kRefs'); const b = new ArrayBuffer(2); Object.defineProperty(h, refs, { get() { return 0; } }); try { SC(0, { transfer: [b, h] }); out.push(['krefs-get-only', 'ok']); } catch (e) { out.push(['krefs-get-only', e.name, b.detached]); } } { const h = await fsP.open(f); await h.close(); const refs = Object.getOwnPropertySymbols(h).find((s) => s.description === 'kRefs'); const b = new ArrayBuffer(2); Object.defineProperty(h, refs, { value: 0, writable: false }); try { SC(0, { transfer: [b, h] }); out.push(['krefs-ro-closed', 'ok']); } catch (e) { out.push(['krefs-ro-closed', e.name, b.detached]); } } { const h = await fsP.open(f); await h.close(); const b = new ArrayBuffer(2); Object.setPrototypeOf(h, null); const r = SC(0, { transfer: [b, h] }); out.push(['null-proto', r === undefined, b.detached]); } { const h = await fsP.open(f); await h.close(); const proto = Object.getPrototypeOf(h); const origDesc = Object.getOwnPropertyDescriptor(proto, kT); delete proto[kT]; const b = new ArrayBuffer(2); try { const r = SC(0, { transfer: [b, h] }); out.push(['del-proto-kT', r === undefined, b.detached]); } finally { if (origDesc) Object.defineProperty(proto, kT, origDesc); } } { const h1 = await fsP.open(f); await h1.close(); Object.defineProperty(h1, Symbol.toStringTag, { value: 'Special' }); try { SC(0, { transfer: [h1, h1] }); } catch (e) { out.push(['dup-own-tag', e.message]); } const h2 = await fsP.open(f); await h2.close(); Object.setPrototypeOf(h2, { [Symbol.toStringTag]: 'ProtoTag', constructor: function Foo() {} }); try { SC(0, { transfer: [h2, h2] }); } catch (e) { out.push(['dup-proto-tag', e.message]); } const h3 = await fsP.open(f); await h3.close(); let tagHit = false; Object.defineProperty(h3, Symbol.toStringTag, { get() { tagHit = true; return 'G'; } }); try { SC(0, { transfer: [h3, h3] }); } catch (e) { out.push(['dup-getter-tag', e.message, tagHit]); } } return out;",
  ],
  [
    'describe-ctor-async-arrow-octal-and-comments',
    "const fAsyncArrowNamed = async () => 1; const fAsyncArrow0 = (0, async () => {}); const fAsyncArrow1 = (0, async (a) => {}); const fAsyncArrowStr = (0, async /*c*/ (a = ')') => {}); const fAsyncMeth = ({ async() {} }).async; Object.defineProperty(fAsyncMeth, 'name', { value: 'changed' }); const fAsyncMethStr = ({ async(a = '=>') {} }).async; Object.defineProperty(fAsyncMethStr, 'name', { value: 'changed' }); const f2028 = eval('(function // c\\u2028After2028() {})'); Object.defineProperty(f2028, 'name', { value: 'changed' }); const f2029 = eval('(function // c\\u2029After2029() {})'); Object.defineProperty(f2029, 'name', { value: 'changed' }); const fOct10 = Function('return ({ 010() {} })[8]')(); Object.defineProperty(fOct10, 'name', { value: 'changed' }); const fOct77 = Function('return ({ 077() {} })[63]')(); Object.defineProperty(fOct77, 'name', { value: 'changed' }); const fDec08 = Function('return ({ 08() {} })[8]')(); Object.defineProperty(fDec08, 'name', { value: 'changed' }); return [['arrowNamed', fAsyncArrowNamed], ['arrow0', fAsyncArrow0], ['arrow1', fAsyncArrow1], ['arrowStr', fAsyncArrowStr], ['meth', fAsyncMeth], ['methStr', fAsyncMethStr], ['c2028', f2028], ['c2029', f2029], ['oct10', fOct10], ['oct77', fOct77], ['dec08', fDec08]].map(([l, fn]) => { try { SC(new Proxy({ constructor: fn }, {})); return [l, 'ok']; } catch (e) { return [l, e.name, e.message]; } });",
  ],
  [
    'host-deserialize-more-internal-modules',
    "const kC = Object.getOwnPropertySymbols(Blob.prototype).find((s) => s.description === 'messaging_clone_symbol'); const b = new Blob(); return ['internal/encoding:Bad', 'internal/streams/readable:Bad', 'internal/validators:Bad', 'internal/util/types:Bad', 'internal/worker:Bad'].map((info) => { b[kC] = () => ({ data: {}, deserializeInfo: info }); try { SC(b); return [info, 'ok']; } catch (e) { return [info, e.name, e.message]; } });",
  ],
  [
    'pollute-object-proto-value-throwing',
    "const o = { get x() { log.push('ox'); return 1; } }; const e = new Error('orig'); Object.defineProperty(e, 'message', { get() { log.push('em'); return 'gm'; }, configurable: true }); Object.defineProperty(Object.prototype, 'value', { get() { throw new Error('proto-val-boom'); }, configurable: true }); try { return [SC(o), SC(e)]; } finally { delete Object.prototype.value; }",
  ],
  [
    'late-view-same-seen-identity',
    'const b = new ArrayBuffer(8); new Uint8Array(b).set([0, 1, 2, 3, 4, 5, 6, 7]); const v = new Uint8Array(b, 3, 2); const c = SC([v, { get x() { b.transfer(); return v; } }]); return [c[0] === c[1].x, c[0].byteOffset, c[0].byteLength, Array.from(c[0])];',
  ],
  [
    'late-view-sibling-detached',
    'const b = new ArrayBuffer(8); new Uint8Array(b).set([0, 1, 2, 3, 4, 5, 6, 7]); const v1 = new Uint8Array(b, 0, 2); const v2 = new Uint8Array(b, 3, 2); const other = new ArrayBuffer(4); new Uint8Array(other)[0] = 55; let after = false; try { const c = SC([v1, { get x() { b.transfer(); return v2; }, get y() { after = true; return 1; } }], { transfer: [other] }); return ["ok", c[1].x.byteOffset, c[1].x.byteLength, after, other.detached]; } catch (e) { return ["err", e.name, e.feature || null, after, other.detached, other.detached ? -1 : new Uint8Array(other)[0]]; }',
  ],
  [
    'late-view-before-detach-transfer-b',
    'const b = new ArrayBuffer(8); const v = new Uint8Array(b, 3, 2); return SC([v, { get x() { b.transfer(); return 1; } }], { transfer: [b] });',
  ],
  [
    'late-view-rab-shrunk-oob-not-detached',
    'const b = new ArrayBuffer(8, { maxByteLength: 16 }); const v = new Uint8Array(b, 3, 2); return SC([b, { get x() { b.resize(2); return v; } }]);',
  ],
  [
    'bundled-builtin-fn-describe',
    "return [['DOMException', DOMException, /^class DOMException\\b/], ['markAsUncloneable', WT.markAsUncloneable, /^function markAsUncloneable\\(/]].map(([l, v, re]) => { try { SC(v); return [l, 'ok']; } catch (e) { return [l, e.name, e.code, re.test(e.message)]; } });",
  ],
  [
    'prepare-stack-trace-internal-frames',
    "const orig = Error.prepareStackTrace; Error.prepareStackTrace = (_, frames) => [frames[0]?.getFunctionName(), frames.findIndex((f) => f.getFunctionName() === 'structuredClone') === 1]; try { SC(() => {}); return 'ok'; } catch (e) { return e.stack; } finally { Error.prepareStackTrace = orig; }",
  ],
  // Last among process.env cases: mutates process.env's mark for the remainder of the process.
  ['process-env-uncloneable', 'WT.markAsUncloneable(process.env); return SC(process.env);'],
];

function cases() {
  const out = [];
  for (const [aname, expr] of ATOMS) {
    for (const [cname, wrap] of CONTAINERS) {
      out.push({
        id: `value/${aname}/${cname}`,
        body: `const input = ${wrap(expr)}; return { input, out: SC(input) };`,
      });
    }
  }
  for (const [bname, setup] of TRANSFER_BUFFERS) {
    for (const [lname, list] of TRANSFER_LISTS) {
      const call =
        list === null
          ? 'SC(value)'
          : lname === 'getter-list'
            ? `SC(value, ${list})`
            : `SC(value, { transfer: ${list} })`;
      out.push({
        id: `transfer/${bname}/${lname}`,
        body: `${setup} watch.push(buf); const out = ${call}; return { input: value, out };`,
      });
    }
  }
  for (const [name, call] of ARGS) {
    out.push({ id: `args/${name}`, body: `return { input: null, out: ${call} };` });
  }
  for (const [name, body] of SCENARIOS) {
    out.push({
      id: `scenario/${name}`,
      body: `const run = async () => { ${body} }; return { input: null, out: await run() };`,
    });
  }
  // Generated axis: resizable-buffer view length-tracking vs fixed across all 13 constructors,
  // offsets, intermediate/partial-tail byte counts, copy & transfer, post-grow/shrink resize,
  // and non-destructive caller bytes.
  const rabCtors = [
    ['Int8Array', 1],
    ['Uint8Array', 1],
    ['Uint8ClampedArray', 1],
    ['Int16Array', 2],
    ['Uint16Array', 2],
    ['Float16Array', 2],
    ['Int32Array', 4],
    ['Uint32Array', 4],
    ['Float32Array', 4],
    ['Float64Array', 8],
    ['BigInt64Array', 8],
    ['BigUint64Array', 8],
    ['DataView', 1],
  ];
  for (const [ctor, bpe] of rabCtors) {
    const offs =
      ctor === 'Uint8Array' ||
      ctor === 'Uint16Array' ||
      ctor === 'Uint32Array' ||
      ctor === 'Float64Array' ||
      ctor === 'DataView'
        ? [0, bpe, 3 * bpe]
        : [0, bpe];
    for (const off of offs) {
      const shapes = [
        ['zero-at-off', off, off + bpe, 0, off + bpe],
        ['grow-room', off + bpe, off + 2 * bpe, 1, off + 2 * bpe],
        ['len-eq-max', off + bpe, off + bpe, 1, off + bpe - 1],
      ];
      if (bpe > 1) {
        shapes.push(['zero-partial-tail', off + bpe - 1, off + bpe, 0, off + bpe]);
        shapes.push(['nonzero-partial-tail', off + 2 * bpe - 1, off + 2 * bpe, 1, off + 2 * bpe]);
      }
      if (bpe >= 4 && off === 0) {
        shapes.push(['zero-mid-tail', off + 1, off + bpe, 0, off + bpe]);
      }
      for (const [shape, len, max, fixedElems, probeResize] of shapes) {
        for (const mode of ['tracking', 'fixed']) {
          const fixedArg = ctor === 'DataView' ? fixedElems * bpe : fixedElems;
          const makeView =
            mode === 'tracking' ? `new ${ctor}(b, ${off})` : `new ${ctor}(b, ${off}, ${fixedArg})`;
          out.push({
            id: `rab-tracking/${ctor}/off-${off}/${shape}/${mode}`,
            body: `const b = new ArrayBuffer(${len}, { maxByteLength: ${max} }); const u = new Uint8Array(b); for (let i = 0; i < u.length; i++) u[i] = (i * 37 + 11) & 255; const before = Array.from(u); const v = ${makeView}; const c = SC(v); const afterBytes = Array.from(u); const afterLen = b.byteLength; c.buffer.resize(${probeResize}); let resizedLen; try { resizedLen = c.byteLength; } catch (e) { resizedLen = e.name; } return { input: null, out: [before.join() === afterBytes.join(), afterLen === ${len}, resizedLen] };`,
          });
          if (off === bpe && (shape === 'grow-room' || shape === 'zero-partial-tail')) {
            out.push({
              id: `rab-tracking-transfer/${ctor}/off-${off}/${shape}/${mode}`,
              body: `const b = new ArrayBuffer(${len}, { maxByteLength: ${max} }); const u = new Uint8Array(b); for (let i = 0; i < u.length; i++) u[i] = (i * 37 + 11) & 255; const v = ${makeView}; const c = SC(v, { transfer: [b] }); const detached = b.detached; c.buffer.resize(${probeResize}); let resizedLen; try { resizedLen = c.byteLength; } catch (e) { resizedLen = e.name; } return { input: null, out: [detached, resizedLen] };`,
            });
          }
        }
      }
    }
  }
  // Generated axis: late views over a buffer detached during serialization (ordinary & RAB,
  // prior record vs transfer list vs absent, remaining getter and second buffer state).
  for (const rab of [false, true]) {
    for (const ctor of ['Uint8Array', 'DataView']) {
      for (const shape of ['3-2', '0-0', '0-track']) {
        for (const mode of ['prior-other', 'prior-b-other', 'transfer-only-b', 'absent']) {
          const mkBuf = rab ? 'new ArrayBuffer(8, { maxByteLength: 16 })' : 'new ArrayBuffer(8)';
          const mkView =
            shape === '3-2'
              ? `new ${ctor}(b, 3, 2)`
              : shape === '0-0'
                ? `new ${ctor}(b, 0, 0)`
                : `new ${ctor}(b, 0)`;
          const call =
            mode === 'prior-other'
              ? 'SC([b, trig], { transfer: [other] })'
              : mode === 'prior-b-other'
                ? 'SC([b, trig], { transfer: [b, other] })'
                : mode === 'transfer-only-b'
                  ? 'SC([trig], { transfer: [b, other] })'
                  : 'SC([trig], { transfer: [other] })';
          const pick = mode === 'prior-other' || mode === 'prior-b-other' ? 'res[1].x' : 'res[0].x';
          out.push({
            id: `late-detached-view/${rab ? 'rab' : 'ord'}/${ctor}/${shape}/${mode}`,
            body: `const b = ${mkBuf}; new Uint8Array(b).set([0,1,2,3,4,5,6,7]); const v = ${mkView}; const other = new ArrayBuffer(4); new Uint8Array(other)[0] = 66; let after = false; const trig = { get x() { b.transfer(); return v; }, get y() { after = true; return 1; } }; try { const res = ${call}; const cv = ${pick}; return { input: null, out: ['ok', cv.byteOffset, cv.byteLength, after, other.detached] }; } catch (e) { return { input: null, out: ['err', e.name, e.code ?? null, e.feature ?? null, e.message, after, other.detached, other.detached ? -1 : new Uint8Array(other)[0]] }; }`,
          });
        }
      }
    }
  }
  return out;
}

function program(list) {
  const recorder = readFileSync(join(__dirname, 'recorder.cjs'), 'utf8');
  const fns = list
    .map(
      (c) =>
        `[${JSON.stringify(c.id)}, ${c.body.includes('await') ? 'async ' : ''}function (SC, WT, log, watch) { ${c.body} }],`,
    )
    .join('\n');
  return `'use strict';
${recorder}
const SC = globalThis.__probeSC || globalThis.structuredClone;
const WT = globalThis.__probeWT || require('node:worker_threads');
// A relative file inside the isolated cwd (\`runCode\`'s __filename is '[eval]', no file).
const tmpFile = () => { const p = 'sc-matrix-fh'; require('node:fs').writeFileSync(p, 'x'); return p; };
const CASES = [
${fns}
];
const fs = require('node:fs');
const only = process.argv[2];
(async () => {
  for (const [id, fn] of CASES) {
    if (only && !id.startsWith(only)) continue;
    const log = [];
    const watch = [];
    let rec;
    try {
      const r = await fn(SC, WT, log, watch);
      rec = { out: await R.describe(r.out, r.input === null ? R.inputSet(undefined) : R.inputSet(r.input)) };
      if (r.watch) watch.push(...r.watch);
    } catch (e) {
      rec = { error: R.error(e) };
    } finally {
      if (watch.length) rec.after = watch.map(R.after);
      if (log.length) rec.log = log.join('|');
    }
    fs.writeSync(1, JSON.stringify([id, rec]) + '\\n');
  }
})().catch((e) => { fs.writeSync(2, 'probe crashed: ' + (e && e.stack) + '\\n'); process.exitCode = 3; });
`;
}

module.exports = {
  cases,
  program,
  ATOMS,
  CONTAINERS,
  TRANSFER_BUFFERS,
  TRANSFER_LISTS,
  ARGS,
  SCENARIOS,
};
