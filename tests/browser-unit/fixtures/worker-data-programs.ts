import type { NodeFileProgram } from './node-file-programs.ts';

// `worker_threads` `workerData` on the kernel path: Node structured-clones it at `new Worker` and a
// SharedArrayBuffer in it stays shared (rolldown's WASI binding ≥ 1.2.13 passes its thread crash
// flags that way; until 2026-12-08 rifty refused anything not JSON-safe: compat process.md).

/** The thread describes what it received, one line per key. */
const DESCRIBE = `const { workerData } = require('node:worker_threads');
const describe = (v) => {
  if (v === undefined) return 'undefined';
  if (typeof v === 'bigint') return 'bigint ' + v;
  if (typeof v === 'number') return 'number ' + (Object.is(v, -0) ? '-0' : String(v));
  if (v instanceof Date) return 'Date ' + v.toISOString();
  if (v instanceof Map) return 'Map ' + JSON.stringify([...v]);
  if (v instanceof Set) return 'Set ' + JSON.stringify([...v]);
  if (v instanceof RegExp) return 'RegExp ' + v.source + ' ' + v.flags;
  if (v instanceof ArrayBuffer) return 'ArrayBuffer ' + v.byteLength + ' ' + [...new Uint8Array(v)];
  if (ArrayBuffer.isView(v)) return v.constructor.name + ' ' + [...v];
  if (v instanceof Error) return v.constructor.name + ' ' + v.message;
  return typeof v + ' ' + JSON.stringify(v);
};
`;

export const workerDataPrograms: readonly NodeFileProgram[] = [
  {
    name: 'worker-data-structured-clone',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const cyclic = { name: 'c' };
cyclic.self = cyclic;
const values = {
  date: new Date(0),
  map: new Map([['a', 1]]),
  set: new Set([1, 2]),
  regexp: /a+/gi,
  bytes: new Uint8Array([1, 2, 3]),
  buffer: new Uint8Array([4, 5]).buffer,
  bigint: 10n,
  negativeZero: -0,
  nan: NaN,
  infinity: Infinity,
  error: new RangeError('r'),
  cyclic,
};
const run = (keys) => {
  const key = keys.shift();
  if (key === undefined) return;
  const w = new Worker(path.join(__dirname, 'thread.js'), { workerData: key === 'none' ? undefined : { key, value: values[key] } });
  w.on('message', (m) => console.log(key, m));
  w.on('exit', (code) => { if (code !== 0) console.log(key, 'exit', code); run(keys); });
};
run(['none', ...Object.keys(values)]);
`,
      'thread.js': `${DESCRIBE}
const { parentPort } = require('node:worker_threads');
if (workerData === undefined) parentPort.postMessage('undefined');
else if (workerData.key === 'cyclic') parentPort.postMessage('cyclic ' + (workerData.value.self === workerData.value));
else parentPort.postMessage(describe(workerData.value));
`,
    },
    argv: ['main.js'],
  },
  {
    // One SharedArrayBuffer, both sides: the parent's store is seen by the thread, the thread's by
    // the parent. The thread's workerData is one object, neither frozen nor copied per read.
    name: 'worker-data-shared-array-buffer',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const sab = new SharedArrayBuffer(8);
const flags = new Int32Array(sab);
Atomics.store(flags, 0, 5);
const w = new Worker(require('node:path').join(__dirname, 'thread.js'), { workerData: { sab, flags } });
w.on('message', (m) => console.log('thread', m));
w.on('exit', (code) => console.log('exit', code, 'parent reads', Atomics.load(flags, 1)));
`,
      'thread.js': `const wt = require('node:worker_threads');
const { workerData, parentPort } = wt;
const flags = new Int32Array(workerData.sab);
parentPort.postMessage('reads ' + Atomics.load(flags, 0) + ', view shares it ' + (workerData.flags.buffer === workerData.sab));
Atomics.store(flags, 1, 7);
workerData.extra = 1;
parentPort.postMessage('same object ' + (wt.workerData === workerData) + ', frozen ' + Object.isFrozen(workerData) + ', extra ' + wt.workerData.extra);
`,
    },
    argv: ['main.js'],
  },
  {
    // At \`new Worker\`, synchronously; the getter is read once; a later change is not seen.
    name: 'worker-data-refusals',
    files: {
      'main.js': `const { Worker, MessageChannel, markAsUncloneable } = require('node:worker_threads');
const path = require('node:path');
const show = (e) => [e.constructor.name, e.name, e.code, JSON.stringify(e.message)].join(' ');
const tagged = {};
markAsUncloneable(tagged);
const refused = {
  function: { f() {} },
  symbol: { s: Symbol('s') },
  'port-unlisted': { port: new MessageChannel().port1 },
  uncloneable: { tagged },
  'getter-throws': { get a() { throw new Error('getter boom'); } },
};
for (const [name, workerData] of Object.entries(refused)) {
  try { new Worker(path.join(__dirname, 'thread.js'), { workerData }); console.log(name, 'constructed'); }
  catch (e) { console.log(name, show(e)); }
}
let reads = 0;
const data = { get once() { reads += 1; return reads; }, later: 'before' };
const w = new Worker(path.join(__dirname, 'thread.js'), { workerData: data });
data.later = 'after';
console.log('getter reads at construction', reads);
w.on('message', (m) => console.log('thread', m));
w.on('exit', (code) => console.log('exit', code));
`,
      'thread.js': `const { workerData, parentPort } = require('node:worker_threads');
parentPort.postMessage(JSON.stringify(workerData));
`,
    },
    argv: ['main.js'],
  },
  {
    // rolldown's binding passes compiled wasm and a shared memory; a module and a shared memory
    // cross, a non-shared memory is refused at \`new Worker\`.
    name: 'worker-data-wasm',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const show = (e) => [e.constructor.name, e.name, e.code, JSON.stringify(e.message)].join(' ');
// (module (memory (import "m" "mem") 1 1 shared) (func (export "get") (result i32) i32.const 0 i32.load))
const bytes = new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,127,2,11,1,1,109,3,109,101,109,2,3,1,1,3,2,1,0,7,7,1,3,103,101,116,0,0,10,9,1,7,0,65,0,40,2,0,11]);
const compiled = new WebAssembly.Module(bytes);
const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
new Int32Array(memory.buffer)[0] = 11;
try { new Worker(path.join(__dirname, 'thread.js'), { workerData: { memory: new WebAssembly.Memory({ initial: 1 }) } }); console.log('non-shared memory constructed'); }
catch (e) { console.log('non-shared memory', show(e)); }
const w = new Worker(path.join(__dirname, 'thread.js'), { workerData: { module: compiled, memory } });
w.on('message', (m) => console.log('thread', m));
w.on('exit', (code) => console.log('exit', code, 'parent reads', new Int32Array(memory.buffer)[1]));
`,
      'thread.js': `const { workerData, parentPort } = require('node:worker_threads');
const { module: compiled, memory } = workerData;
parentPort.postMessage('module ' + (compiled instanceof WebAssembly.Module) + ', memory ' + (memory instanceof WebAssembly.Memory) + ' shared ' + (memory.buffer instanceof SharedArrayBuffer));
const instance = new WebAssembly.Instance(compiled, { m: { mem: memory } });
parentPort.postMessage('instance reads ' + instance.exports.get());
new Int32Array(memory.buffer)[1] = 13;
`,
    },
    argv: ['main.js'],
  },
  {
    // The constructor's transferList (array-like, as Node reads it): a listed buffer is detached at
    // \`new Worker\`; an unlisted one is copied.
    name: 'worker-data-transfer-list',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const show = (e) => [e.constructor.name, e.name, e.code, JSON.stringify(e.message)].join(' ');
const start = (name, opts, after) => {
  try {
    const w = new Worker(path.join(__dirname, 'thread.js'), opts);
    console.log(name, 'constructed', after());
    return new Promise((resolve) => { w.on('message', (m) => console.log(name, 'thread', m)); w.on('exit', () => resolve(true)); });
  } catch (e) { console.log(name, show(e), after()); return Promise.resolve(false); }
};
(async () => {
  await start('empty list', { workerData: { b: new ArrayBuffer(2) }, transferList: [] }, () => '');
  const listed = new ArrayBuffer(4);
  await start('buffer listed', { workerData: { b: listed }, transferList: [listed] }, () => 'sender byteLength ' + listed.byteLength);
  const unlisted = new ArrayBuffer(4);
  await start('buffer only in list', { workerData: { b: new ArrayBuffer(2) }, transferList: [unlisted] }, () => 'sender byteLength ' + unlisted.byteLength);
})();
`,
      'thread.js': `const { workerData, parentPort } = require('node:worker_threads');
parentPort.postMessage('b ' + workerData.b.byteLength);
`,
    },
    argv: ['main.js'],
  },
  {
    // A port in the constructor's transferList: Node moves it into the thread's workerData; rifty
    // refuses it (declared ceiling, compat process.md): moved at construction it is the sync-bridge
    // shape whose creator would hang in Atomics.wait. \`worker-post-transfer-port\` is the way that
    // moves a port as Node does.
    name: 'worker-data-transfer-list-port',
    files: {
      'main.js': `const { Worker, MessageChannel } = require('node:worker_threads');
const show = (e) => [e.constructor.name, e.name, e.code, JSON.stringify(e.message)].join(' ');
const { port1, port2 } = new MessageChannel();
let w;
port1.onmessage = (e) => { console.log('port1 got', e.data); port1.close(); w.postMessage('ack'); };
const withPort = { workerData: { b: new ArrayBuffer(2), port: port2 }, transferList: [port2] };
try { w = new Worker(require('node:path').join(__dirname, 'thread.js'), withPort); console.log('port listed constructed'); }
catch (e) { console.log('port listed', show(e)); port1.close(); }
if (w) {
  w.on('message', (m) => console.log('port listed thread', m));
  w.on('exit', (code) => console.log('port listed exit', code));
}
`,
      'thread.js': `const { workerData, parentPort } = require('node:worker_threads');
// The thread waits for the parent's ack, so the port message cannot race the thread's exit.
workerData.port.postMessage('via the port');
workerData.port.close();
parentPort.once('message', () => { parentPort.postMessage('b ' + workerData.b.byteLength); parentPort.close(); });
`,
    },
    argv: ['main.js'],
    nodeStdout:
      'port listed constructed\nport1 got via the port\nport listed thread b 2\nport listed exit 0\n',
  },
  {
    // Pinned, declared: a platform object Chromium refuses (Blink's `<Interface> object could not be
    // cloned.`) Node clones as a plain object (AbortSignal, TextEncoder) or refuses in its own words
    // (URL): rifty names the gap on all three clone surfaces. Compat process.md ❌.
    name: 'worker-data-host-object',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const show = (e) => [e.constructor.name, e.name, e.code, JSON.stringify(e.message)].join(' ');
const values = { url: () => new URL('http://a/'), signal: () => AbortSignal.abort(), encoder: () => new TextEncoder() };
const run = (keys) => {
  const key = keys.shift();
  if (key === undefined) {
    const w = new Worker(path.join(__dirname, 'thread.js'), { workerData: 'post' });
    w.on('message', (m) => console.log('thread', m));
    w.on('online', () => {
      for (const [k, make] of Object.entries(values)) {
        try { w.postMessage({ k, v: make() }); console.log('postMessage', k, 'sent'); } catch (e) { console.log('postMessage', k, show(e)); }
      }
      w.postMessage('done');
    });
    w.on('exit', (code) => console.log('exit', code));
    return;
  }
  let w;
  try { w = new Worker(path.join(__dirname, 'thread.js'), { workerData: { [key]: values[key]() } }); }
  catch (e) { console.log('workerData', key, show(e)); run(keys); return; }
  w.on('message', (m) => console.log('workerData', key, 'thread', m));
  w.on('exit', () => run(keys));
};
run(Object.keys(values));
`,
      'thread.js': `const { workerData, parentPort } = require('node:worker_threads');
const show = (e) => [e.constructor.name, e.name, e.code, JSON.stringify(e.message)].join(' ');
if (workerData !== 'post') parentPort.postMessage(JSON.stringify(Object.values(workerData)[0]) + ' ' + Object.getPrototypeOf(Object.values(workerData)[0]).constructor.name);
else {
  try { parentPort.postMessage({ url: new URL('http://a/') }); } catch (e) { parentPort.postMessage('parentPort url ' + show(e)); }
  parentPort.on('message', (m) => { if (m === 'done') parentPort.close(); else parentPort.postMessage('got ' + m.k + ' ' + JSON.stringify(m.v)); });
}
`,
    },
    argv: ['main.js'],
    nodeStdout:
      'workerData url DOMException DataCloneError 25 "Cannot clone object of unsupported type."\nworkerData signal thread {} Object\nworkerData encoder thread {} Object\npostMessage url DOMException DataCloneError 25 "Cannot clone object of unsupported type."\npostMessage signal sent\npostMessage encoder sent\nthread parentPort url DOMException DataCloneError 25 "Cannot clone object of unsupported type."\nthread got signal {}\nthread got encoder {}\nexit 0\n',
  },
];
