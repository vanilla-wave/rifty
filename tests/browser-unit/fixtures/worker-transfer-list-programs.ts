import type { NodeFileProgram } from './node-file-programs.ts';

// `worker_threads` transfer lists, as Node reads and refuses them: `postMessage(value, list)` in
// both directions (an iterable or `{ transfer }`), and the constructor's `transferList` (read
// array-like: `length` and indices, never an iterator). A list's error comes before the clone's.

/** Each list form posted through `post` / passed to `construct`: one line per form. */
const FORMS = `const { MessageChannel, markAsUntransferable } = require('node:worker_threads');
const show = (e) => [e.constructor.name, e.name, e.code, JSON.stringify(e.message)].join(' ');
const buf = () => new ArrayBuffer(2);
const detached = () => { const b = buf(); structuredClone(b, { transfer: [b] }); return b; };
const untransferable = () => { const b = buf(); markAsUntransferable(b); return b; };
const closedPort = () => { const { port1, port2 } = new MessageChannel(); port1.close(); port2.close(); return port1; };
const movedPort = () => { const { port1, port2 } = new MessageChannel(); structuredClone(port1, { transfer: [port1] }); port2.close(); return port1; };
const port = () => { const { port1, port2 } = new MessageChannel(); port2.close(); return port1; };
const fn = { f() {} };
// [name, value, list, the buffer whose byteLength is reported after the call]
const listForms = () => {
  const b = buf(), set = buf(), gen = buf(), opt = buf(), dup = buf(), d2 = buf(), whole = buf(), lead = buf(), p = port();
  const inMessage = port(), noIter = buf(), byIndex = buf(), rs = new ReadableStream();
  const replaced = [byIndex];
  replaced[Symbol.iterator] = function* () {};
  return [
    ['null', 1, null], ['empty object', 1, {}], ['transfer undefined', 1, { transfer: undefined }],
    ['transfer null', 1, { transfer: null }], ['iterator not a function', 1, { [Symbol.iterator]: 1, transfer: [noIter] }, noIter],
    ['an array, its iterator replaced', 1, replaced, byIndex],
    ['duplicate stream', 1, [rs, rs]], ['stream before invalid', 1, [new ReadableStream(), {}]],
    ['a function', 1, () => {}], ['five', 1, 5], ['a string', 1, 'ab'], ['true', 1, true],
    ['transfer five', 1, { transfer: 5 }],
    ['a Set', 1, new Set([set]), set], ['a generator', 1, (function* () { yield gen; })(), gen],
    ['transfer option', 1, { transfer: [opt] }, opt], ['an array', 1, [b], b],
    ['duplicate buffer', 1, [dup, dup], dup], ['duplicate port', 1, [p, p]],
    ['detached buffer', 1, [detached()]], ['untransferable buffer', 1, [untransferable()]],
    ['closed port', 1, [closedPort()]], ['moved port', 1, [movedPort()]],
    ['an object', 1, [{}]], ['a number', 1, [1]], ['a view', 1, [new Uint8Array(2)]],
    ['a SharedArrayBuffer', 1, [new SharedArrayBuffer(2)]], ['a hole', 1, [, buf()]],
    ['invalid before duplicate', 1, [{}, d2, d2]], ['duplicate before invalid', 1, [lead, lead, {}], lead],
    ['uncloneable value, valid list', fn, [whole], whole],
    ['uncloneable value, duplicate list', fn, [buf(), buf()].map((x, i, a) => a[0])],
    ['port in message, another listed', { port: inMessage }, [port()]],
  ];
};
exports.tryPost = (post) => listForms().map(([name, value, list, watched]) => {
  let line;
  try { post(value, list); line = name + ' posted'; } catch (e) { line = name + ' ' + show(e); }
  return watched === undefined ? line : line + ', byteLength ' + watched.byteLength;
});
exports.tryConstruct = (construct) => {
  const b = buf(), like = buf(), set = buf(), opt = buf(), whole = buf();
  const forms = [
    ['five', 1, 5], ['true', 1, true], ['a function', 1, () => {}], ['a string', 1, 'ab'],
    ['transfer option', 1, { transfer: [opt] }, opt], ['a Set', 1, new Set([set]), set],
    ['array-like', 1, { length: 1, 0: like }, like], ['an array', 1, [b], b],
    ['duplicate buffer', 1, [buf(), buf()].map((x, i, a) => a[0])], ['detached buffer', 1, [detached()]],
    ['closed port', 1, [closedPort()]], ['an object', 1, [{}]],
    ['uncloneable workerData, valid list', fn, [whole], whole],
  ];
  return forms.map(([name, workerData, list, watched]) => {
    let line;
    try { construct(workerData, list); line = name + ' constructed'; } catch (e) { line = name + ' ' + show(e); }
    return watched === undefined ? line : line + ', byteLength ' + watched.byteLength;
  });
};
`;

export const workerTransferListPrograms: readonly NodeFileProgram[] = [
  {
    name: 'worker-transfer-list-forms',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const { tryPost, tryConstruct } = require('./forms.js');
const entry = path.join(__dirname, 'thread.js');
for (const line of tryConstruct((workerData, transferList) => new Worker(entry, { workerData, transferList }))) console.log('ctor', line);
const w = new Worker(entry, { workerData: 'forms' });
for (const line of tryPost((v, l) => w.postMessage(v, l))) console.log('parent', line);
w.postMessage('go');
w.on('message', (m) => {
  if (!Array.isArray(m)) return;
  for (const line of m) console.log('thread', line);
  w.postMessage('end');
});
w.on('exit', (code) => {
  console.log('exit', code);
  // After 'exit' Node reads neither the value nor the list: every form posts, nothing detaches.
  for (const line of tryPost((v, l) => w.postMessage(v, l))) console.log('after exit', line);
});
`,
      'forms.js': FORMS,
      'thread.js': `const { parentPort, workerData } = require('node:worker_threads');
const { tryPost } = require('./forms.js');
if (workerData === 'forms') {
  parentPort.on('message', (m) => {
    if (m === 'go') {
      const lines = tryPost((v, l) => parentPort.postMessage(v, l));
      try { parentPort.postMessage(1, [parentPort]); lines.push('source port posted'); }
      catch (e) { lines.push('source port ' + [e.constructor.name, e.name, e.code, JSON.stringify(e.message)].join(' ')); }
      parentPort.postMessage(lines);
    }
    else if (m === 'end') parentPort.close();
  });
}
`,
    },
    argv: ['main.js'],
  },
  {
    // Pinned, declared: a web stream in the list (both directions, and the constructor's) is a
    // NotImplementedError after the list's own checks; Node moves it. Compat process.md ❌.
    name: 'worker-transfer-list-stream',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const entry = require('node:path').join(__dirname, 'thread.js');
const ts = new TransformStream();
try { new Worker(entry, { workerData: { ts }, transferList: [ts] }); console.log('ctor constructed'); }
catch (e) { console.log('ctor', e.name, e.message); }
const w = new Worker(entry, { workerData: 'post' });
const rs = new ReadableStream({ start(c) { c.enqueue('chunk'); c.close(); } });
try { w.postMessage({ rs }, [rs]); console.log('parent posted, locked', rs.locked); }
catch (e) { console.log('parent', e.name, e.message); w.postMessage('none'); }
w.on('message', (m) => console.log('parent got', typeof m === 'string' ? m : 'a ' + m.ws.constructor.name));
w.on('exit', (code) => console.log('exit', code));
`,
      'thread.js': `const { parentPort, workerData } = require('node:worker_threads');
if (workerData === 'post') parentPort.once('message', async (m) => {
  if (m !== 'none') parentPort.postMessage('thread read ' + (await m.rs.getReader().read()).value);
  const ws = new WritableStream();
  try { parentPort.postMessage({ ws }, [ws]); parentPort.postMessage('thread posted'); }
  catch (e) { parentPort.postMessage('thread ' + e.name + ' ' + e.message); }
  parentPort.close();
});
`,
    },
    argv: ['main.js'],
    nodeStdout:
      'ctor constructed\nparent posted, locked true\nparent got thread read chunk\nparent got a WritableStream\nparent got thread posted\nexit 0\n',
  },
  {
    // The Buffer pool slab is untransferable, as Node's (`markAsUntransferable` in `createPool`): every
    // surface that would detach it refuses, and the pool's other Buffers live on.
    name: 'worker-transfer-pooled-buffer',
    files: {
      'main.js': `const { Worker, MessageChannel, isMarkedAsUntransferable } = require('node:worker_threads');
const { Buffer } = require('node:buffer');
const show = (e) => [e.constructor.name, e.name, e.code, JSON.stringify(e.message)].join(' ');
const t = (label, f) => { try { console.log(label, 'ok', f()); } catch (e) { console.log(label, show(e)); } };
const b = Buffer.from('ab');
console.log('marked', isMarkedAsUntransferable(b.buffer), isMarkedAsUntransferable(Buffer.allocUnsafeSlow(2).buffer));
const w = new Worker(require('node:path').join(__dirname, 'thread.js'));
w.on('exit', (code) => console.log('exit', code));
t('worker postMessage', () => w.postMessage(b, [b.buffer]));
const { port1 } = new MessageChannel();
t('port postMessage', () => port1.postMessage(b, [b.buffer]));
t('structuredClone', () => structuredClone(b, { transfer: [b.buffer] }).length);
t('transfer()', () => b.buffer.transfer().byteLength);
t('transferToFixedLength()', () => b.buffer.transferToFixedLength().byteLength);
t('byte stream enqueue', () => { new ReadableStream({ type: 'bytes', start(c) { c.enqueue(b); } }); });
const reader = new ReadableStream({ type: 'bytes' }).getReader({ mode: 'byob' });
reader.read(Buffer.from('yz')).then(() => console.log('byob read ok'), (e) => console.log('byob read', show(e))).then(() => {
  console.log('pool intact', b.toString(), b.buffer.byteLength, Buffer.from('cd').toString());
  port1.close();
  w.postMessage('bye');
});
`,
      'thread.js': `require('node:worker_threads').parentPort.once('message', () => process.exit(0));
`,
    },
    argv: ['main.js'],
  },
];
