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
  const inMessage = port();
  return [
    ['null', 1, null], ['empty object', 1, {}], ['transfer undefined', 1, { transfer: undefined }],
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
w.on('exit', (code) => console.log('exit', code));
`,
      'forms.js': FORMS,
      'thread.js': `const { parentPort, workerData } = require('node:worker_threads');
const { tryPost } = require('./forms.js');
if (workerData === 'forms') {
  parentPort.on('message', (m) => {
    if (m === 'go') parentPort.postMessage(tryPost((v, l) => parentPort.postMessage(v, l)));
    else if (m === 'end') parentPort.close();
  });
}
`,
    },
    argv: ['main.js'],
  },
];
