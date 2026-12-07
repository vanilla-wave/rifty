import type { NodeFileProgram } from './node-file-programs.ts';

// `worker_threads` postMessage refusals: Node throws to the caller and the channel lives on
// (until 2026-12-07 rifty's kernel closed the channel instead; compat process.md).

/** Each uncloneable shape (value, transferList) posted through `post`: one line per shape, what the caller caught. */
const SHAPES = `const { MessageChannel } = require('node:worker_threads');
const show = (e) => [e.constructor.name, e.name, e.code, JSON.stringify(e.message)].join(' ');
exports.tryShapes = (post) => {
  const detached = new ArrayBuffer(4);
  structuredClone(detached, { transfer: [detached] });
  const port = () => new MessageChannel().port1;
  const shapes = {
    function: [{ f() {} }],
    arrow: [[1, () => {}]],
    symbol: [Symbol('s')],
    'port-in-message': [{ port: port() }],
    'detached-buffer': [detached],
    'getter-throws': [{ get a() { throw new Error('getter boom'); } }],
    // A list that does not name the message's port: Node's refusal, not a transfer gap.
    'port-in-message-empty-list': [{ port: port() }, []],
    'port-in-message-buffer-list': [{ port: port() }, [new ArrayBuffer(2)]],
    'port-in-message-empty-transfer': [{ port: port() }, { transfer: [] }],
  };
  return Object.entries(shapes).map(([name, [value, list]]) => {
    try { post(value, list); return name + ' posted'; } catch (e) { return name + ' ' + show(e); }
  });
};
`;

export const workerPostMessagePrograms: readonly NodeFileProgram[] = [
  {
    // Both directions; the parent's first posts run before the thread starts (Node clones at the
    // call: a later change to the value is not seen), its second ones while it runs. The thread
    // writes stdout after its own refused posts, then ends.
    name: 'worker-post-uncloneable',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const { tryShapes } = require('./shapes.js');
const w = new Worker(path.join(__dirname, 'thread.js'));
for (const line of tryShapes((m, l) => w.postMessage(m, l))) console.log('parent early', line);
const snapshot = { v: 1 };
w.postMessage(snapshot);
snapshot.v = 2;
w.postMessage('go');
w.on('message', (m) => {
  if (Array.isArray(m)) {
    for (const line of m) console.log('thread', line);
    for (const line of tryShapes((v, l) => w.postMessage(v, l))) console.log('parent live', line);
    w.postMessage('end');
  } else console.log('parent got', m);
});
w.on('error', (e) => console.log('error', e));
w.on('exit', (code) => console.log('exit', code));
`,
      'shapes.js': SHAPES,
      'thread.js': `const { parentPort } = require('node:worker_threads');
const { tryShapes } = require('./shapes.js');
parentPort.on('message', (m) => {
  if (m === 'go') parentPort.postMessage(tryShapes((v, l) => parentPort.postMessage(v, l)));
  else if (m === 'end') {
    process.stdout.write('thread stdout after its refused posts\\n');
    parentPort.postMessage('bye');
    parentPort.close();
  } else parentPort.postMessage('thread got ' + JSON.stringify(m));
});
`,
    },
    argv: ['main.js'],
  },
  {
    // Pinned, declared: rifty drops a transferList, so a listed ArrayBuffer arrives as a copy and
    // the sender's stays whole (Node detaches it: byteLength 0). Compat process.md
    // `worker_threads` postMessage transferList ⚠️; backlog worker-threads-post-message-transfer-list.
    name: 'worker-post-transfer-buffer',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const w = new Worker(require('node:path').join(__dirname, 'thread.js'));
const b = new ArrayBuffer(4);
w.postMessage(b, [b]);
console.log('parent sender byteLength', b.byteLength);
w.on('message', (m) => console.log('parent got', m instanceof ArrayBuffer ? 'an ArrayBuffer of ' + m.byteLength : m));
w.on('exit', (code) => console.log('exit', code));
`,
      'thread.js': `const { parentPort } = require('node:worker_threads');
parentPort.once('message', (m) => {
  const b = new ArrayBuffer(8);
  parentPort.postMessage(b, [b]);
  parentPort.postMessage('thread got ' + m.byteLength + ', its sender byteLength ' + b.byteLength);
  parentPort.close();
});
`,
    },
    argv: ['main.js'],
    nodeStdout:
      'parent sender byteLength 0\nparent got an ArrayBuffer of 8\nparent got thread got 4, its sender byteLength 0\nexit 0\n',
  },
  {
    // Pinned, declared: a MessagePort in a transferList is a loud NotImplementedError, both
    // directions (it closed the channel before: later messages lost, the parent waited forever).
    // Compat process.md `worker_threads` postMessage transferList ❌.
    name: 'worker-post-transfer-port',
    files: {
      'main.js': `const { Worker, MessageChannel } = require('node:worker_threads');
const w = new Worker(require('node:path').join(__dirname, 'thread.js'));
const { port1, port2 } = new MessageChannel();
w.on('message', (m) => console.log('parent got', typeof m === 'string' ? m : 'a port ' + (m.port !== undefined)));
w.on('exit', (code) => { console.log('exit', code); port1.close(); });
try {
  w.postMessage({ port: port2 }, [port2]);
  console.log('parent posted a port');
  port1.once('message', (m) => { console.log('port1 got', m); w.postMessage('after'); });
} catch (e) {
  console.log('parent', e.name, e.message);
  w.postMessage('after');
}
`,
      'thread.js': `const { parentPort, MessageChannel } = require('node:worker_threads');
parentPort.on('message', (m) => {
  if (m !== 'after') { m.port.postMessage('via the port'); m.port.close(); return; }
  parentPort.postMessage('thread got after');
  const { port1 } = new MessageChannel();
  try { parentPort.postMessage({ port: port1 }, [port1]); } catch (e) { parentPort.postMessage('thread ' + e.name + ' ' + e.message); }
  parentPort.close();
});
`,
    },
    argv: ['main.js'],
    nodeStdout:
      'parent posted a port\nport1 got via the port\nparent got thread got after\nparent got a port true\nexit 0\n',
  },
];
