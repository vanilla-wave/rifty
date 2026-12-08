import type { Invariant } from '../../../tools/node-parity-runner/cases/fs/file-signal-too-late-program.ts';
import type { NodeFileProgram } from './node-file-programs.ts';

// A worker thread's fatal error reaches its parent as Node's `'error'` (the error itself, through
// Node's `internal/error_serdes`), then `'exit'` with the fatal status (#565: rolldown's WASI pool
// listens to `'error'` only). Each row prints what the parent observes.

/** One line per value as the parent receives it: class, brand, own keys, the stack's head. */
const SHOW = `const show = (e) => {
  if (typeof e !== 'object' || e === null) return typeof e + ' ' + String(e);
  const proto = Object.getPrototypeOf(e);
  const head = typeof e.stack === 'string' ? JSON.stringify(e.stack.split('\\n')[0]) : typeof e.stack;
  return [proto === null ? 'null-proto' : proto.constructor.name, e instanceof Error,
    Object.prototype.toString.call(e), JSON.stringify(e.name), JSON.stringify(e.message),
    JSON.stringify(e.code), Object.keys(e).join('|') || '-', head].join(' ');
};
`;

// Kinds a thread can die of, by the path its error takes in the thread.
const THREAD = `const { parentPort } = require('node:worker_threads');
class Custom extends Error {
  constructor(m) { super(m); this.name = 'CustomName'; this.extra = 7; this.code = 'E_CUSTOM'; }
}
const kinds = {
  'top-level': () => { throw new Error('boom'); },
  'post-then-exit': () => { parentPort.postMessage('m1'); parentPort.postMessage('m2'); process.exit(3); },
  'post-then-end': () => { parentPort.postMessage('m1'); },
  'type-error': () => { throw new TypeError('bad type'); },
  custom: () => { throw new Custom('custom boom'); },
  string: () => { throw 'just a string'; },
  number: () => { throw 42; },
  null: () => { throw null; },
  object: () => { throw { a: 1 }; },
  symbol: () => { throw Symbol.for('thrown'); },
  function: () => { throw function thrownFn() {}; },
  'uncloneable-prop': () => { const e = new Error('with fn'); e.extra = { f() {} }; throw e; },
  'cause-cycle': () => { const e = new Error('cyclic'); e.cause = e; throw e; },
  'buffer-prop': () => { const e = new Error('with buffer'); e.extra = Buffer.from('ab'); throw e; },
  'buffer-thrown': () => { throw Buffer.from('cd'); },
  // A getter read once by Node's serializer; a second read would see a function.
  'getter-flip': () => {
    const e = new Error('flip');
    let reads = 0;
    e.extra = { get x() { reads += 1; return reads === 1 ? 1 : () => {}; } };
    throw e;
  },
  // v8.serialize refuses a SharedArrayBuffer: the props fall through to the plain Error.
  'sab-prop': () => { const e = new Error('with sab'); e.extra = new SharedArrayBuffer(1); throw e; },
  // Node's serializer carries it; rifty's codec cannot (compat advanced IPC accessor-with-view ❌).
  'accessor-with-view': () => {
    const e = new Error('mixed');
    e.code = 'E_PARSE';
    e.extra = { bytes: Buffer.from('ab'), get n() { return 1; } };
    throw e;
  },
  'revoked-proxy': () => { const p = Proxy.revocable({}, {}); p.revoke(); throw p.proxy; },
  'revoked-proxy-timer': () => setTimeout(() => { const p = Proxy.revocable({}, {}); p.revoke(); throw p.proxy; }, 0),
  wasm: () => {
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 7, 5,
      1, 1, 102, 0, 0, 10, 5, 1, 3, 0, 0, 11]);
    new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.f();
  },
  timer: () => setTimeout(() => { throw new Error('from timer'); }, 0),
  'next-tick': () => process.nextTick(() => { throw new Error('from nextTick'); }),
  reject: () => { Promise.reject(new Error('rejected')); },
  'reject-value': () => { Promise.reject(5); },
  // Node: postMessage throws DataCloneError and the port stays open.
  'post-uncloneable-caught': () => {
    try { parentPort.postMessage({ f() {} }); } catch (e) { parentPort.postMessage('still open ' + e.name); }
  },
  'post-uncloneable': () => { parentPort.postMessage({ f() {} }); },
  'post-getter-throws-caught': () => {
    try { parentPort.postMessage({ get a() { throw new Error('getter boom'); } }); } catch (e) { parentPort.postMessage('still open ' + e.message); }
    throw new Error('fatal after');
  },
  'post-getter-throws': () => { parentPort.postMessage({ get a() { throw new Error('getter boom'); } }); },
  'url-prop': () => { const e = new Error('with url'); e.code = 'E_URL'; e.extra = new URL('http://h/'); throw e; },
  'post-then-throw': () => { parentPort.postMessage('before'); throw new Error('after post'); },
  'in-message-handler': () => parentPort.once('message', () => {
    parentPort.postMessage('got');
    throw new Error('in handler');
  }),
  'exit-listener-code': () => {
    process.on('exit', (c) => { parentPort.postMessage('thread exit ' + c); process.exitCode = 9; });
    throw new Error('exit listener sets 9');
  },
  'listener-throws': () => {
    process.on('uncaughtException', () => { throw new Error('listener threw'); });
    throw new Error('first');
  },
  'listener-handles': () => {
    process.on('uncaughtException', (e) => parentPort.postMessage('handled ' + e.message));
    throw new Error('handled one');
  },
};
kinds[require('node:worker_threads').workerData]();
`;

/** Runs `kinds` one Worker at a time; each prints its messages, `'error'` and `'exit'`. */
const each = (
  kinds: readonly string[],
  extra = false,
): string => `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const util = require('node:util');
${SHOW}
const run = (i) => {
  const kind = ${JSON.stringify(kinds)}[i];
  if (kind === undefined) return;
  const w = new Worker(path.join(__dirname, 'thread.js'), { workerData: kind });
  w.on('message', (m) => console.log(kind, 'message', m));
  w.on('error', (e) => {
    console.log(kind, 'error', show(e));
    if (e !== null && typeof e === 'object' && 'cause' in e) console.log(kind, 'cause', util.inspect(e.cause));
    ${extra ? "if (e !== null && typeof e === 'object' && 'extra' in e) console.log(kind, 'extra', Object.prototype.toString.call(e.extra), e.extra?.constructor?.name, Buffer.isBuffer(e.extra), JSON.stringify(e.extra));" : ''}
  });
  w.on('exit', (code) => {
    console.log(kind, 'exit', code);
    run(i + 1);
  });
  if (kind === 'in-message-handler') w.postMessage('go');
};
run(0);
`;

// Rows where Node v24.16.0 races (`node main.js`, one process at a time; idle, beside 13 busy loops,
// and on a stalled core: `taskset -c 0` beside a spinner there): its stdout keeps `text` in every
// measured run, asserted of live Node and of rifty (`nodeInvariant`); rifty's outcome is pinned
// (node-file-pins.json).

// The thread's message (its port) and its fatal error (the Worker's internal port) cross on two
// ports, or the termination drops the error. Idle 160: 134 no 'error', 24 message first, 2
// 'error' first; beside load 40: 38/2/0; stalled 190: 109, 61, 20 (#637 review r2).
const TERMINATE_REST = 'exit 1\nterminate resolved 1\n';
const TERMINATE_RACE: Invariant = {
  text: '`message before` and `error after post` (either order) or `message before` alone, then `exit 1`, `terminate resolved 1`',
  broken: (stdout) =>
    [
      'message before\n',
      'message before\nerror after post\n',
      'error after post\nmessage before\n',
    ].some((head) => stdout === head + TERMINATE_REST)
      ? null
      : TERMINATE_RACE.text,
};

// The thread's `'exit'`-listener message (its port) and its fatal error (the Worker's internal
// port) cross on two ports.
const LISTENERS_MESSAGE = 'exit-listener-code message thread exit 1\n';
const LISTENERS_ERROR =
  'exit-listener-code error Error true [object Error] "Error" "exit listener sets 9"  - "Error: exit listener sets 9"\n';
const LISTENERS_REST = `exit-listener-code exit 9
listener-throws error Error true [object Error] "Error" "listener threw"  - "Error: listener threw"
listener-throws exit 1
listener-handles message handled handled one
listener-handles exit 0
`;
/** Message first / 'error' first: idle 160: 156/4; beside load 40: 39/1; stalled 160: 149/11. */
const THREAD_LISTENERS: Invariant = {
  text: "Node's lines, `exit-listener-code`'s message and its 'error' in either order",
  broken: (stdout) =>
    stdout === LISTENERS_MESSAGE + LISTENERS_ERROR + LISTENERS_REST ||
    stdout === LISTENERS_ERROR + LISTENERS_MESSAGE + LISTENERS_REST
      ? null
      : THREAD_LISTENERS.text,
};

/** Each racing row's invariant check, by program name. */
export const workerErrorInvariants: ReadonlyMap<string, Invariant> = new Map([
  ['worker-error-terminate-race', TERMINATE_RACE],
  ['worker-error-thread-listeners', THREAD_LISTENERS],
]);

const row = (name: string, kinds: readonly string[], extra = false) => ({
  name,
  files: { 'main.js': each(kinds, extra), 'thread.js': THREAD },
  argv: ['main.js'],
});

export const workerErrorPrograms: readonly NodeFileProgram[] = [
  row('worker-error-paths', ['top-level', 'timer', 'next-tick', 'reject', 'reject-value']),
  // A thread's messages reach its parent before 'exit', its exit() too (#649: the kernel closed the
  // control port on the Worker's exit message, frames still queued).
  row('worker-messages-before-exit', ['post-then-exit', 'post-then-end']),
  // The same kernel handle carries a forked child's IPC: its sends reach the parent before 'exit'
  // (Node v24.16.0: 40 of 40 per mode, #649).
  {
    name: 'child-messages-before-exit',
    files: {
      'main.js': `const { fork } = require('node:child_process');
const path = require('node:path');
const modes = ['exit', 'disconnect', 'end'];
const run = (i) => {
  const mode = modes[i];
  if (mode === undefined) return;
  const child = fork(path.join(__dirname, 'child.js'), [mode], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  child.on('message', (m) => console.log(mode, 'message', m));
  child.on('exit', (code) => console.log(mode, 'exit', code));
  child.on('close', () => run(i + 1));
};
run(0);
`,
      'child.js': `process.send('m1');
process.send('m2');
if (process.argv[2] === 'exit') process.exit(3);
if (process.argv[2] === 'disconnect') process.disconnect();
`,
    },
    argv: ['main.js'],
  },
  // Pinned: the cyclic cause arrives as Node's (a null-prototype object with `[inspect.custom]`),
  // but rifty's `util.inspect` reads no custom hook — `{}` (compat isolate-host.md `util.inspect.custom` ❌).
  row('worker-error-errors', ['type-error', 'custom', 'wasm', 'uncloneable-prop', 'cause-cycle']),
  row('worker-error-non-errors', ['string', 'number', 'null', 'object', 'symbol', 'function']),
  // Node's v8.serialize value table, a snapshot read once (ADR-0448 codec).
  row('worker-error-serializer', ['buffer-prop', 'getter-flip', 'sab-prop'], true),
  // Pinned, declared gaps — an 'error' always, never none: a thrown Buffer is no custom-inspected
  // object (rifty's Buffer has no hook; compat isolate-host.md `util.inspect.custom` ❌) but arrives as
  // a Buffer; rifty's `util.inspect` throws on a revoked Proxy (Node: `<Revoked Proxy>`), so the parent
  // gets Node's ERR_WORKER_UNSERIALIZABLE_ERROR; a value the advanced IPC codec refuses where Node's
  // serializer carries it (a nested accessor beside a view; a platform object: a URL property, the
  // DOMException of an uncaught DataCloneError) arrives as that NotImplementedError (compat process.md).
  row(
    'worker-error-gaps',
    [
      'buffer-thrown',
      'revoked-proxy',
      'revoked-proxy-timer',
      'accessor-with-view',
      'url-prop',
      'post-uncloneable',
    ],
    true,
  ),
  row('worker-error-order', [
    'post-then-throw',
    'in-message-handler',
    'post-uncloneable-caught',
    'post-getter-throws-caught',
    'post-getter-throws',
  ]),
  {
    ...row('worker-error-thread-listeners', [
      'exit-listener-code',
      'listener-throws',
      'listener-handles',
    ]),
    nodeInvariant: THREAD_LISTENERS.text,
  },
  {
    // rolldown's WASI pool shape: a wasm trap in the thread, the parent listens to 'error' only.
    name: 'worker-error-error-listener-only',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const w = new Worker(require('node:path').join(__dirname, 'thread.js'), { workerData: 'wasm' });
w.on('error', (e) => console.log('error', e.name, e.message));
process.on('exit', (code) => console.log('parent exit', code));
`,
      'thread.js': THREAD,
    },
    argv: ['main.js'],
  },
  {
    // emnapi/wasi-threads' handler: logs, then rethrows — the parent dies of the thread's error.
    // Pinned: the parent's fatal report is rifty's COI one (compat process.md fatal stderr bytes ⚠️);
    // the line naming the trap and the status are Node's.
    name: 'worker-error-rethrown',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const w = new Worker(require('node:path').join(__dirname, 'thread.js'), { workerData: 'wasm' });
w.on('error', (e) => {
  console.error('worker (tid = 1) sent an error! ' + e.message);
  throw e;
});
process.on('exit', (code) => console.log('parent exit', code));
`,
      'thread.js': THREAD,
    },
    argv: ['main.js'],
  },
  {
    // No 'error' listener: the parent's own uncaught exception.
    // Pinned: rifty's COI fatal report (compat process.md fatal stderr bytes ⚠️); status Node's.
    name: 'worker-error-unlistened',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const w = new Worker(require('node:path').join(__dirname, 'thread.js'), { workerData: 'type-error' });
w.on('exit', (code) => console.log('exit', code));
process.on('exit', (code) => console.log('parent exit', code));
`,
      'thread.js': THREAD,
    },
    argv: ['main.js'],
  },
  {
    // An `execArgv` preload that is missing or throws (ADR-0449): the thread dies before its entry.
    name: 'worker-error-preload',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const run = (i) => {
  const kind = ['./missing.cjs', './pre-throws.cjs'][i];
  if (kind === undefined) return;
  const w = new Worker(path.join(__dirname, 'entry.js'), { execArgv: ['--require', kind] });
  w.on('error', (e) => console.log(kind, 'error', e instanceof Error, e.name, e.code,
    JSON.stringify(e.requireStack), JSON.stringify(e.message.split('\\n')[0])));
  w.on('exit', (code) => { console.log(kind, 'exit', code); run(i + 1); });
};
run(0);
`,
      'entry.js': `console.log('entry ran');\n`,
      'pre-throws.cjs': `throw new RangeError('preload threw');\n`,
    },
    argv: ['main.js'],
  },
  {
    // terminate() at the thread's first message, the thread throwing after it: Node's 'error'
    // races the termination (`TERMINATE_RACE`).
    name: 'worker-error-terminate-race',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const w = new Worker(require('node:path').join(__dirname, 'thread.js'), { workerData: 'post-then-throw' });
w.on('message', (m) => {
  console.log('message', m);
  w.terminate().then((code) => console.log('terminate resolved', code));
});
w.on('error', (e) => console.log('error', e.message));
w.on('exit', (code) => console.log('exit', code));
`,
      'thread.js': THREAD,
    },
    argv: ['main.js'],
    nodeInvariant: TERMINATE_RACE.text,
  },
  {
    // A crashing thread leaves its sibling running (Node: threads are independent).
    name: 'worker-error-sibling-survives',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const counter = new Worker(path.join(__dirname, 'counter.js'));
let crashed = false;
// Bounds the row where 'error' never comes: a loud line, never a hang.
const unheard = () => { console.log('no error within 5 s'); counter.postMessage('go on'); };
counter.on('message', (n) => {
  console.log('counter', n);
  if (n === 2 && !crashed) {
    crashed = true;
    const dying = new Worker(path.join(__dirname, 'thread.js'), { workerData: 'timer' });
    const bound = setTimeout(unheard, 5000);
    dying.on('error', (e) => {
      clearTimeout(bound);
      console.log('dying error', e.message);
      counter.postMessage('go on');
    });
    dying.on('exit', (code) => console.log('dying exit', code));
  }
});
counter.on('exit', (code) => console.log('counter exit', code));
`,
      'counter.js': `const { parentPort } = require('node:worker_threads');
let n = 0;
const tick = () => parentPort.postMessage(++n);
tick();
tick();
parentPort.once('message', () => setTimeout(() => { tick(); tick(); parentPort.close(); }, 50));
`,
      'thread.js': THREAD,
    },
    argv: ['main.js'],
  },
  {
    // The parent is blocked in Atomics.wait while the thread dies; 'error' follows the wait.
    name: 'worker-error-parent-waits',
    files: {
      'main.js': `const { Worker } = require('node:worker_threads');
const w = new Worker(require('node:path').join(__dirname, 'thread.js'), { workerData: 'top-level' });
w.on('error', (e) => console.log('error', e.message));
w.on('exit', (code) => console.log('exit', code));
console.log('wait', Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000));
`,
      'thread.js': THREAD,
    },
    argv: ['main.js'],
  },
];
