/**
 * The exit differential (PR #486 review rounds 2–3): where an action sits × what it does,
 * observed as stdout (an `'exit'` count line per emission included), the first error
 * line of stderr, the exit code and — `node <file>` lane — the files the run leaves
 * (name → contents). One generated program per cell; the same program is `node -e`
 * (`runCode`) and `node <file>` (a sandbox's `exec`), each in a fresh directory.
 */
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SITES } from '../../../tools/checks/deferral-sites.mjs';

const PRELUDE =
  "const stream = require('stream'); const fs = require('fs'); let __n = 0; process.on('exit', (c) => console.log('exit#' + ++__n, c));";
const READ_ONLY =
  "Object.defineProperty(process, '_exiting', { value: false, writable: false, configurable: true });";

/** Where the action runs. */
export const PLACES: Readonly<Record<string, (act: string) => string>> = {
  natural: (act) => `process.on('exit', () => { ${act} });`,
  explicit: (act) => `process.on('exit', () => { ${act} }); process.exit(0);`,
  fatal: (act) =>
    `process.on('exit', () => { ${act} }); setTimeout(() => { throw new Error('boom') }, 1);`,
  beforeExit: (act) => `process.once('beforeExit', () => { ${act} });`,
  flagged: (act) => `process._exiting = true; ${act}`,
  // `_exiting` replaced before the exit (round 3): Node's natural exit writes its field,
  // `exit()` and `nextTick` the property.
  deleted: (act) => `delete process._exiting; process.on('exit', () => { ${act} });`,
  readOnly: (act) => `${READ_ONLY} process.on('exit', () => { ${act} });`,
  readOnlyExit: (act) => `${READ_ONLY} process.on('exit', () => { ${act} }); process.exit(3);`,
  getter: (act) =>
    `Object.defineProperty(process, '_exiting', { get() { return false }, configurable: true }); process.on('exit', () => { ${act} });`,
  setter: (act) =>
    `{ let v = false; Object.defineProperty(process, '_exiting', { get() { return v }, set(x) { console.log('set', x); v = x }, configurable: true }) } process.on('exit', () => { ${act} });`,
  deletedInListener: (act) => `process.on('exit', () => { delete process._exiting; ${act} });`,
  readOnlyInListener: (act) => `process.on('exit', () => { ${READ_ONLY} ${act} });`,
};

const FILE = "fs.writeFileSync('f', '');";

/** What it does: top-level setup, then the action. */
export const ACTIONS: Readonly<Record<string, readonly [setup: string, act: string]>> = {
  write: ['const log = new stream.PassThrough(); log.pipe(process.stdout);', "log.write('W\\n')"],
  end: ['const log = new stream.PassThrough(); log.pipe(process.stdout);', "log.end('E\\n')"],
  push: [
    "const r = new stream.Readable({ read() {} }); r.on('data', (d) => console.log('d', String(d)));",
    "r.push('P')",
  ],
  pipe: [
    "const r = new stream.Readable({ read() {} }); const w = new stream.Writable({ write(c, e, cb) { console.log('w', String(c)); cb() } });",
    "r.pipe(w); r.push('Q')",
  ],
  iterate: [
    '',
    "(async () => { for await (const c of stream.Readable.from(['a'])) { console.log('it', c); process.exitCode = 6 } })()",
  ],
  fromData: [
    '',
    "stream.Readable.from(['a']).on('data', (d) => { console.log('fd', d); process.exitCode = 4 })",
  ],
  tick: ['', "process.nextTick(() => { console.log('tick'); process.exitCode = 5 })"],
  microtask: ['', "queueMicrotask(() => { console.log('mt'); process.exitCode = 3 })"],
  immediate: ['', "setImmediate(() => { console.log('imm'); process.exitCode = 2 })"],
  fsCallback: [
    '',
    "fs.writeFile(require('os').tmpdir() + '/xd-' + process.pid, 'x', () => { console.log('fs'); process.exitCode = 7 })",
  ],
  // Files the run leaves (round 3): an fs call made at exit, directly or from queued work.
  fsDirect: [FILE, "fs.writeFile('f', 'x', () => console.log('cb'))"],
  fsQueued: [FILE, "queueMicrotask(() => fs.writeFile('f', 'x', () => console.log('cb')))"],
  fsAwait: [
    FILE,
    "(async () => { await null; fs.writeFile('f', 'x', () => console.log('cb')) })()",
  ],
  fsPromises: [FILE, "queueMicrotask(() => fs.promises.writeFile('f', 'x'))"],
  fsAppend: [FILE, "queueMicrotask(() => fs.appendFile('f', 'x', () => console.log('cb')))"],
  reject: ['', "Promise.reject(new Error('rj'))"],
  exitCode: ['', 'process.exitCode = 9'],
  exit: ['', 'process.exit(8)'],
  clearFlag: ['', 'process._exiting = false; process.exitCode = (process.exitCode ?? 0) + 1'],
  // Round 4: `exitCode` changed in the listener, then by a microtask it queued — after a fatal
  // Node's status is the listener's (`undefined` → 1), the microtask's never.
  codeClearThenSet: [
    '',
    'process.exitCode = undefined; queueMicrotask(() => { process.exitCode = 0 })',
  ],
  codeSetThenSet: ['', 'process.exitCode = 4; queueMicrotask(() => { process.exitCode = 8 })'],
};

/**
 * Round 4: an intrinsic a guest replaces around the action and restores right after
 * (Node's own paths read primordials). The replacement throws: any call rifty makes to it
 * while the action runs shows. Crossed with `SWAP_ACTIONS` only, at top level and in a
 * natural exit's `'exit'` listener.
 */
export const SWAPPED: Readonly<Record<string, string>> = {
  ReflectGet: 'Reflect, "get"',
  ReflectApply: 'Reflect, "apply"',
  Boolean: 'globalThis, "Boolean"',
  ObjectDefineProperty: 'Object, "defineProperty"',
  MapGet: 'Map.prototype, "get"',
  MapSet: 'Map.prototype, "set"',
  WeakMapGet: 'WeakMap.prototype, "get"',
  WeakMapSet: 'WeakMap.prototype, "set"',
  FunctionCall: 'Function.prototype, "call"',
  FunctionApply: 'Function.prototype, "apply"',
  FunctionBind: 'Function.prototype, "bind"',
};
export const SWAP_ACTIONS: readonly string[] = ['tick', 'microtask', 'exit'];

/** `act` with `[object, key]` replaced by a throwing function while it runs. */
function swapped(target: string, act: string): string {
  return `{ const __dp = Object.defineProperty, __gd = Object.getOwnPropertyDescriptor; const [__o, __k] = [${target}]; const __d = __gd(__o, __k); __dp(__o, __k, { value() { throw new Error('swapped ' + __k) }, writable: true, configurable: true }); try { ${act} } finally { __dp(__o, __k, __d) } }`;
}

/**
 * Review round 5: APIs whose callback Node runs from a task (a tick, a thread-pool or a
 * background-task completion) that never comes once the process is exiting; `%` is the
 * callback. Each sets `exitCode` (`set`) or rejects (`rej`), in every place.
 */
const WASM = 'new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])';
const READABLE = 'const __r = new stream.Readable({ read() {} });';
export const TASK_APIS: Readonly<Record<string, string>> = {
  randomBytes: "require('crypto').randomBytes(4, %)",
  randomFill: "require('crypto').randomFill(Buffer.alloc(4), %)",
  randomInt: "require('crypto').randomInt(4, %)",
  // PR #586: zlib's async write, work then an I/O completion turn (`node-streams.ts`).
  zlibGzip: "require('zlib').gzip('x', %)",
  zlibStreamWrite: "require('zlib').createGzip().write('x', %)",
  callbackify: "require('util').callbackify(async () => 1)(%)",
  callbackifyRejects: "require('util').callbackify(async () => { throw new Error('cb') })(%)",
  readableData: `{ ${READABLE} __r.on('data', %); __r.push('x') }`,
  readableOnceData: `{ ${READABLE} __r.once('data', %); __r.push('x') }`,
  readableAsyncPush: `{ ${READABLE} __r.on('data', %); Promise.resolve().then(() => __r.push('x')) }`,
  readableEnd: `{ ${READABLE} __r.on('end', %).resume(); __r.push(null) }`,
  duplexData:
    "{ const __d = new stream.Duplex({ read() {}, write(c, e, cb) { cb() } }); __d.on('data', %); __d.push('x') }",
  readablePipe: `{ ${READABLE} __r.pipe(new stream.Writable({ write(c, e, cb) { (%)(); cb() } })); __r.push('x') }`,
  passThroughPipe:
    "{ const __p = new stream.PassThrough(); __p.pipe(new stream.Writable({ write(c, e, cb) { (%)(); cb() } })); __p.write('x') }",
  asyncGenerator:
    "(async () => { for await (const c of stream.Readable.from((async function* () { yield 'a' })())) (%)() })()",
  readStreamError: "fs.createReadStream('/nope').on('error', %)",
  writeStreamFinish: "fs.createWriteStream('/nope/x').on('error', %)",
  watchClose: "fs.watch('.').on('close', %).close()",
  wasmCompile: `WebAssembly.compile(${WASM}).then(%)`,
  wasmInstantiate: `WebAssembly.instantiate(${WASM}).then(%)`,
  wasmInvalid: 'WebAssembly.compile(new Uint8Array(3)).then(%)',
};
const TASK_CALLBACKS: Readonly<Record<string, string>> = {
  set: '() => { process.exitCode = 9 }',
  rej: "() => { Promise.reject(new Error('rj')) }",
};
/** PR #586: a zlib write pending when the exit begins — natural (the loop runs it) or `exit()`. */
const PENDING: Readonly<Record<string, (act: string) => string>> = {
  natural: (act) => act,
  exit: (act) => `${act}; process.exit(0);`,
};
const PENDING_APIS = ['zlibGzip', 'zlibStreamWrite'] as const;
/** Top-level WebAssembly: whether it settles before the drain ends is PR #485's. */
const WASM_AT_TOP = (place: string, api: string): boolean =>
  place === 'flagged' && api.startsWith('wasm');

/**
 * Review round 5, classes 2–4: a fatal, or an end, whose own path meets a replaced intrinsic.
 * stderr is compared in full (location header, stack frames and Node's version aside).
 */
const POISONS: Readonly<Record<string, string>> = {
  assignThrows: "Object.assign = () => { throw new Error('poison') }",
  assignUndefined: 'Object.assign = () => undefined',
  assignObject: 'Object.assign = () => ({})',
  assignTarget: 'Object.assign = (t) => t',
  errorThrows: 'globalThis.Error = function () { throw 1 }',
  isInteger: 'Number.isInteger = () => false',
  number: 'globalThis.Number = () => 0',
  setIterator: "Set.prototype[Symbol.iterator] = () => { throw new Error('si') }",
  arrayIterator: "Array.prototype[Symbol.iterator] = () => { throw new Error('ai') }",
  defineProperty: "Object.defineProperty = () => { throw new Error('dp') }",
  errorObject: 'globalThis.Error = function () { return {} }',
  push: "Array.prototype.push = () => { throw new Error('pu') }",
  trunc: 'Math.trunc = () => 0',
  emit: "process.emit = () => { throw new Error('pe') }",
  freeze: "Object.freeze = () => { throw new Error('fr') }",
  reflectApply: "Reflect.apply = () => { throw new Error('ra') }",
  functionCall: "Function.prototype.call = () => { throw new Error('fc') }",
  exitCodeSetter:
    "Object.defineProperty(Object.prototype, 'exitCode', { set() { throw new Error('es') }, get() { return 5 }, configurable: true })",
  codeSetter:
    "Object.defineProperty(Error.prototype, 'code', { set() { throw new Error('cs') }, configurable: true })",
};
const BOOM = "throw new Error('boom')";
const POISONED: Readonly<Record<string, (poison: string) => string>> = {
  lateMicrotask: (p) => `process.on('exit', () => { queueMicrotask(() => { ${p} }) });`,
  lateAwait: (p) => `process.on('exit', async () => { await null; ${p} });`,
  lateUnhandled: (p) =>
    `process.on('unhandledRejection', () => { ${p} }); process.on('exit', () => { Promise.reject(1) });`,
  inListener: (p) => `process.on('exit', () => { ${p} });`,
  crash: (p) => `${p}; ${BOOM}`,
  crashZero: (p) => `process.exitCode = 0; ${p}; ${BOOM}`,
  crashTimer: (p) => `process.on('exit', () => {}); ${p}; setTimeout(() => { ${BOOM} }, 1);`,
  crashTimerZero: (p) =>
    `process.exitCode = 0; process.on('exit', () => {}); ${p}; setTimeout(() => { ${BOOM} }, 1);`,
  crashInTimer: (p) => `setTimeout(() => { ${p}; ${BOOM} }, 1);`,
  rejection: (p) => `${p}; Promise.reject(new Error('boom'));`,
};
/** Class 3's caught `exit()`, class 4's two shapes. */
const TERMINAL_SHAPES: Readonly<Record<string, string>> = {
  exitCaughtAssign:
    'const __o = Object.assign; Object.assign = () => undefined; try { process.exit(8) } catch {} Object.assign = __o;',
  tickArgument:
    "process.on('exit', () => { const __o = Object.assign; Object.assign = () => ({ code: 'CUSTOM' }); try { process.nextTick(42) } catch (e) { if (e.code === 'CUSTOM') process.exitCode = 9 } finally { Object.assign = __o } });",
  tickArgumentArray:
    "process.on('exit', () => { const __o = Array.isArray; Array.isArray = () => { throw new Error('ia') }; try { process.nextTick(42) } catch (e) { if (e.code !== 'ERR_INVALID_ARG_TYPE') process.exitCode = 9 } finally { Array.isArray = __o } });",
  ...Object.fromEntries(
    ['Readable', 'Writable', 'Duplex', 'PassThrough'].map((name) => [
      `throwingExiting${name}`,
      `Object.defineProperty(process, '_exiting', { get() { throw new Error('ge') }, configurable: true }); new stream.${name}({ read() {}, write(c, e, cb) { cb() } }).destroy(); console.log('after');`,
    ]),
  ),
};

/**
 * A promise a host task settles before the exit begins: what its continuation throws or rejects
 * is reported (PR #485's final review: lost on `main`). `held`: a timer keeps the loop alive
 * past it; `bare`: only the compile does.
 * One unexplained loss is on record (PR #486, with #485 and #509 merged; linux-x64, 20 cores):
 * `settled:held:instantiate/await [file]` gave exit 0 and an empty stderr in 1 of 3522 runs at load
 * 62 (live Node 0 of 1761); 0 of 480 at load 11–33; 0 of 14 976 focused at load 59–65. Cause not
 * established then; it is V8's minor GC task, off in the worker since round 6 (0 of 24 070 at
 * concurrency 4). The cells stay strict: a red is a bug (`backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc`).
 */
const SETTLED_BY: Readonly<Record<string, string>> = {
  compile: `WebAssembly.compile(${WASM})`,
  instantiate: `WebAssembly.instantiate(${WASM})`,
};
const THROWS = "throw new Error('boom')";
const CONTINUATIONS: Readonly<Record<string, (p: string) => string>> = {
  throws: (p) => `${p}.then(() => { ${THROWS} });`,
  throwsLater: (p) => `${p}.then((m) => m).then(() => { ${THROWS} });`,
  finally: (p) => `${p}.finally(() => { ${THROWS} });`,
  async: (p) => `${p}.then(async () => { ${THROWS} });`,
  asyncAwait: (p) => `${p}.then(async () => { await 0; ${THROWS} });`,
  await: (p) => `(async () => { await ${p}; ${THROWS} })();`,
  rejects: (p) => `${p}.then(() => { Promise.reject(new Error('boom')) });`,
  microtask: (p) => `${p}.then(() => { queueMicrotask(() => { ${THROWS} }) });`,
  listener: (p) =>
    `process.on('unhandledRejection', (e) => { console.log('UR', e.message); process.exitCode = 7 }); ${p}.then(() => { ${THROWS} });`,
  caught: (p) => `${p}.then(() => { ${THROWS} }).catch(() => { process.exitCode = 5 });`,
};
const HELD: Readonly<Record<string, string>> = { held: 'setTimeout(() => {}, 100);', bare: '' };

/**
 * Review round 6: each site of `tools/checks/deferral-sites.mjs` × argument class, in a natural
 * exit's listener, after clearing `_exiting` there, after an `await` there, and in `exit(0)`'s.
 */
const SITE_PRELUDE =
  "require('fs').writeFileSync('q', 'q'); const cb = (...a) => { console.log('CB', a.map((x) => (x === null ? 'null' : x instanceof Error ? (x.code ?? x.name) : typeof x)).join()); process.exitCode = 9 }; const attempt = (f) => { try { f(); console.log('returned') } catch (e) { console.log('thrown', e.code ?? e.name); process.exitCode = 4 } }; const settled = (p) => p.then((v) => { console.log('value', typeof v); process.exitCode = 9 }, (e) => { console.log('rejected', e.code ?? e.name); process.exitCode = 5 });";
const SITE_PLACES: Readonly<Record<string, (act: string) => string>> = {
  exit: (act) => `process.on('exit', () => { ${act} });`,
  cleared: (act) => `process.on('exit', () => { process._exiting = false; ${act} });`,
  awaited: (act) => `process.on('exit', async () => { await null; ${act} });`,
  explicit: (act) => `process.on('exit', () => { ${act} }); process.exit(0);`,
};

/** Review round 6: a `Readable`'s state when `'exit'` fires × what its listener then does. */
const STREAM_R = 'const r = new stream.Readable({ read() {} });';
const DATA = "r.on('data', (d) => { console.log('d', String(d)); process.exitCode = 3 });";
const READ_ALL =
  "r.on('readable', () => { console.log('R'); let c; while ((c = r.read()) !== null) console.log('r', String(c)); process.exitCode = 3 });";
const END = "r.on('end', () => console.log('END')); r.on('close', () => console.log('CLOSE'));";
/** A `'readable'` listener beside `'data'`: Node's `flowing` is false; a `'resume'` listener. */
const READABLE_STATES: Readonly<Record<string, string>> = {
  dataReadable: `${STREAM_R} ${DATA} r.on('readable', () => {});`,
  readableData: `${STREAM_R} r.on('readable', () => {}); ${DATA}`,
  passDataReadable: `const r = new stream.PassThrough(); ${DATA} r.on('readable', () => {});`,
  passReadable: "const r = new stream.PassThrough(); r.on('readable', () => {});",
  resumed: `const r = new stream.PassThrough(); ${DATA} r.on('resume', () => console.log('RESUME')); r.pause(); r.write('a');`,
  resumeListener: `${STREAM_R} ${DATA} r.on('resume', () => console.log('RESUME'));`,
};
const STREAM_STATES: Readonly<Record<string, string>> = {
  fresh: STREAM_R,
  read: `${STREAM_R} r.read(0);`,
  flowing: `${STREAM_R} ${DATA}`,
  paused: `${STREAM_R} ${DATA} r.pause();`,
  pausedLater: `${STREAM_R} ${DATA} setTimeout(() => r.pause(), 1);`,
  readable: `${STREAM_R} ${READ_ALL}`,
  buffered: `${STREAM_R} r.push('a');`,
  bufferedRead: `${STREAM_R} r.push('a'); r.read(0);`,
  bufferedPaused: `${STREAM_R} ${DATA} r.pause(); r.push('a');`,
  ended: `${STREAM_R} r.push('a'); r.push(null);`,
  endedEmpty: `${STREAM_R} r.push(null);`,
  iterator: `${STREAM_R} const it = r[Symbol.asyncIterator]();`,
  iterating: `${STREAM_R} const it = r[Symbol.asyncIterator](); it.next().then((v) => console.log('it', v.done, String(v.value)));`,
  iteratorAndData: `${STREAM_R} const it = r[Symbol.asyncIterator](); ${DATA}`,
  piped: `${STREAM_R} r.pipe(new stream.Writable({ write(c, e, f) { console.log('w', String(c)); process.exitCode = 3; f() } }));`,
  objects: `const r = new stream.Readable({ objectMode: true, read() {} }); ${DATA}`,
  pulls: `let n = 0; const r = new stream.Readable({ read() { if (n++ < 1) this.push('p' + n) } }); ${DATA}`,
  passThrough: `const r = new stream.PassThrough(); ${DATA}`,
  passThroughIdle: 'const r = new stream.PassThrough();',
  destroyed: `${STREAM_R} r.on('error', () => {}); r.destroy();`,
  ...READABLE_STATES,
};
const STREAM_ACTIONS: Readonly<Record<string, string>> = {
  push: "r.push('x');",
  pushTwice: "r.push('x'); r.push('y');",
  end: 'r.push(null);',
  pushEnd: "r.push('x'); r.push(null);",
  resume: 'r.resume();',
  resumePush: "r.resume(); r.push('x');",
  resumePushEnd: "r.resume(); r.push('x'); r.push(null);",
  pausePush: "r.pause(); r.push('x');",
  data: "r.on('data', (d) => console.log('D2', String(d)));",
  dataPush: "r.on('data', (d) => console.log('D2', String(d))); r.push('x');",
  dataEnd: "r.on('data', (d) => console.log('D2', String(d))); r.push(null);",
  readable: "r.on('readable', () => console.log('R2'));",
  readableEnd: "r.on('readable', () => console.log('R2')); r.push(null);",
  read: "console.log('read', String(r.read()));",
  pushRead: "r.push('x'); console.log('read', String(r.read()));",
  unshift: "r.unshift('u');",
  next: "(r[Symbol.asyncIterator]()).next().then((v) => console.log('n', v.done, String(v.value)));",
  pushNext:
    "r.push('x'); (r[Symbol.asyncIterator]()).next().then((v) => console.log('n', v.done, String(v.value)));",
  nextPushNext:
    "{ const j = r[Symbol.asyncIterator](); j.next().then((v) => console.log('n1', v.done, String(v.value))); r.push('x'); j.next().then((v) => console.log('n2', v.done, String(v.value))); }",
  pipe: "r.pipe(new stream.Writable({ write(c, e, f) { console.log('W2', String(c)); f() } })); r.push('x');",
  destroy: 'r.destroy();',
  resumeEnd: 'r.resume(); if (r.end) r.end(); else r.push(null);',
};

/**
 * Review round 6, blockers 1 and 8: a fatal's status is its own — a second error, or the report's
 * own guest code, decides it only where Node lets it.
 */
const FIRST: Readonly<Record<string, string>> = {
  throws: BOOM,
  timer: `setTimeout(() => { LATE; ${BOOM} }, 1);`,
  rejects: "Promise.reject(new Error('boom'));",
  tick: `process.nextTick(() => { LATE; ${BOOM} });`,
  listener: `process.on('exit', () => { LATE }); ${BOOM}`,
};
const LATE: Readonly<Record<string, string>> = {
  tick: 'process.nextTick(() => { SET; FAIL })',
  microtask: 'queueMicrotask(() => { SET; FAIL })',
  then: 'Promise.resolve().then(() => { SET; FAIL })',
  data: "require('stream').Readable.from(['a']).on('data', () => { SET; FAIL })",
  tickData:
    "process.nextTick(() => require('stream').Readable.from(['a']).on('data', () => { SET; FAIL }))",
};
const FAILS: Readonly<Record<string, string>> = {
  throw: "throw new Error('late')",
  reject: "Promise.reject(new Error('late'))",
  none: '',
};
/** Where a value is thrown or rejected. */
const THROWN_AT: Readonly<Record<string, string>> = {
  top: 'throw VALUE',
  tick: 'process.nextTick(() => { throw VALUE })',
  timer: 'setTimeout(() => { throw VALUE }, 1)',
  microtask: 'queueMicrotask(() => { throw VALUE })',
  writeCallback:
    "new (require('stream').Writable)({ write(c, e, cb) { cb() } }).write('x', () => { throw VALUE })",
  exit: "process.on('exit', () => { throw VALUE })",
  exitMicrotask: "process.on('exit', () => { queueMicrotask(() => { throw VALUE }) })",
  exitExplicit: "process.on('exit', () => { throw VALUE }); process.exit(0)",
  reject: 'Promise.reject(VALUE)',
  exitReject: "process.on('exit', () => { Promise.reject(VALUE) })",
  exitAwaitReject: "process.on('exit', async () => { await null; throw VALUE })",
};
/** Values a throw can carry that a comparison, a brand check or a report may mishandle. */
const VALUES: Readonly<Record<string, string>> = {
  nan: 'NaN',
  minusZero: '-0',
  undefined: 'undefined',
  null: 'null',
  empty: "''",
  bigint: '0n',
  symbol: "Symbol('s')",
  plain: '({ a: 1 })',
  forged: "Object.assign(new Error('x'), { code: 'RIFTY_PROCESS_EXIT', exitCode: 0 })",
  forgedPlain: "({ code: 'RIFTY_PROCESS_EXIT', exitCode: 5 })",
  revoked:
    '(() => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy })()',
  trapped: "new Proxy({}, { get() { console.log('trap'); process.exitCode = 7 } })",
  getter: "({ get code() { throw new Error('getter') } })",
  accessor: "({ get message() { console.log('acc'); process.exitCode = 5 } })",
  classGetter:
    "new (class C { get message() { console.log('acc'); process.exitCode = 6; return 'm' } })()",
  messageToString:
    "({ message: { toString() { console.log('str'); process.exitCode = 2; return 'm' } } })",
  error: "new Error('e')",
};
const LISTENERS: Readonly<Record<string, string>> = {
  none: '',
  listeners:
    "process.on('uncaughtException', (e) => { console.log('UE', typeof e) }); process.on('unhandledRejection', (e) => { console.log('UR', typeof e) });",
};
function thrownCells(): Cell[] {
  const out: Cell[] = [];
  for (const [at, shape] of Object.entries(THROWN_AT))
    for (const [name, value] of Object.entries(VALUES))
      for (const [listeners, setup] of Object.entries(LISTENERS))
        out.push({
          id: `thrown:${at}/${name}:${listeners}`,
          code: `${setup} ${shape.replace('VALUE', value)}`,
        });
  // A status set before the throw: no fatal's, where the value began none.
  for (const [at, shape] of Object.entries(THROWN_AT))
    for (const name of PRESET_VALUES)
      for (const code of ['0', '7'])
        out.push({
          id: `thrown:${at}/${name}:preset${code}`,
          code: `process.exitCode = ${code}; ${shape.replace('VALUE', VALUES[name] ?? '')}`,
        });
  return out;
}

const PRESET_VALUES = ['forged', 'forgedPlain', 'error', 'nan', 'revoked'];

/** Where the listener's work runs. */
const WHEN: Readonly<Record<string, (act: string) => string>> = {
  sync: (act) => `process.on('exit', () => { ${act} });`,
  microtask: (act) => `process.on('exit', () => { queueMicrotask(() => { ${act} }) });`,
  await: (act) => `process.on('exit', async () => { await null; ${act} });`,
};
const EXPLICIT = 'setTimeout(() => process.exit(0), 10);';
/** How a `'readable'` listener (or an iterator) got to a stream with a `'data'` consumer. */
const ATTACHED: Readonly<Record<string, string>> = {
  on: `${DATA} r.on('readable', f);`,
  onFirst: `r.on('readable', f); ${DATA}`,
  addListener: `${DATA} r.addListener('readable', f);`,
  once: `${DATA} r.once('readable', f);`,
  prepend: `${DATA} r.prependListener('readable', f);`,
  prependOnce: `${DATA} r.prependOnceListener('readable', f);`,
  emitterOn: `${DATA} require('events').prototype.on.call(r, 'readable', f);`,
  offBefore: `${DATA} r.on('readable', f); r.off('readable', f);`,
  removeAllBefore: `${DATA} r.on('readable', f); r.removeAllListeners('readable');`,
  pipe: "r.pipe(new stream.Writable({ write(c, e, cb) { console.log('W', String(c)); process.exitCode = 4; cb() } })); r.on('readable', f);",
  pipePrepend:
    "r.pipe(new stream.Writable({ write(c, e, cb) { console.log('W', String(c)); process.exitCode = 4; cb() } })); r.prependListener('readable', f);",
  iterator: `const it = r[Symbol.asyncIterator](); it.next(); ${DATA}`,
  iteratorRemoved: `const it = r[Symbol.asyncIterator](); it.next(); ${DATA} r.removeAllListeners('readable');`,
  iteratorReturned: `const it = r.iterator({ destroyOnReturn: false }); it.next(); it.return(); ${DATA}`,
  iteratorLogged: `const it = r[Symbol.asyncIterator](); it.next().then((v) => console.log('it', String(v.value))); ${DATA} r.removeAllListeners('readable');`,
  iteratorUnasked: `r.iterator({ destroyOnReturn: false }).return(); ${DATA}`,
  iteratorUnaskedListened: `const it = r.iterator({ destroyOnReturn: false }); ${DATA} it.return();`,
  stateCopied: `r._readableState = { ...r._readableState }; ${DATA}`,
  stateCopiedLater: `${DATA} r._readableState = Object.assign({}, r._readableState);`,
  stateProxied: `r._readableState = new Proxy(r._readableState, {}); ${DATA}`,
  readableOnly: "r.on('readable', f);",
  iteratorIdle: `const it = r[Symbol.asyncIterator](); ${DATA}`,
  none: DATA,
};
const ATTACHED_ACTS: Readonly<Record<string, string>> = {
  push: "r.push('y');",
  pushTwice: "r.push('x'); r.push('y');",
  pushEnd: "r.push('y'); r.push(null);",
  offPush: "r.off('readable', f); r.push('y');",
  removeAllPush: "r.removeAllListeners('readable'); r.push('y');",
  removeAllNoName: "r.removeAllListeners(); r.push('y');",
  prependPush: "r.prependListener('readable', f); r.push('y');",
  resumePush: "r.resume(); r.push('y');",
  offDataResumePush:
    "r.off('readable', f); r.on('data', (x) => { console.log('e', String(x)); process.exitCode = 3 }); r.resume(); r.push('y');",
  pauseResumePush: "r.pause(); r.resume(); r.push('y');",
  resumeEvent: "r.on('resume', () => { console.log('res'); process.exitCode = 9 }); r.resume();",
};
/** A stream's own `'resume'` at exit, with no `'data'` listener. */
const RESUMED: Readonly<Record<string, string>> = {
  fresh: '',
  paused: 'r.pause();',
  data: DATA,
  dataPaused: `${DATA} r.pause();`,
  readable: "r.on('readable', f);",
  listenedBefore: `${DATA} r.on('resume', () => { console.log('RES') }); r.pause();`,
};
function attachedCells(): Cell[] {
  const out: Cell[] = [];
  const start = `const stream = require('stream'); ${STREAM_R} const f = () => {};`;
  for (const [attached, setup] of Object.entries(ATTACHED))
    for (const [act, code] of Object.entries(ATTACHED_ACTS))
      for (const [when, at] of Object.entries(WHEN))
        for (const exit of ['natural', 'explicit'])
          out.push({
            id: `attached:${exit}:${when}:${attached}/${act}`,
            code: `${start} ${setup} ${at(code)} ${exit === 'explicit' ? EXPLICIT : ''}`,
            ...(act === 'resumeEvent' ? {} : { lanes: ['e'] }),
          });
  for (const [state, setup] of Object.entries(RESUMED))
    for (const [when, at] of Object.entries(WHEN))
      for (const exit of ['natural', 'explicit'])
        out.push({
          id: `resumed:${exit}:${when}/${state}`,
          code: `${start} ${setup} ${at(ATTACHED_ACTS.resumeEvent ?? '')} ${exit === 'explicit' ? EXPLICIT : ''}`,
        });
  return out;
}

/** `stream.finished` with a callback, and what it refuses. */
const FINISHED: Readonly<Record<string, string>> = {
  error: "r.emit('error', new Error('x'));",
  destroy: "r.destroy(new Error('x'));",
  close: 'r.destroy();',
};
const FINISHED_ON: Readonly<Record<string, string>> = {
  readable: 'const r = new stream.Readable({ read() {} });',
  writable: 'const r = new stream.Writable({ write(c, e, cb) { cb() } });',
  duplex: 'const r = new stream.Duplex({ read() {}, write(c, e, cb) { cb() } });',
};
function finishedCells(): Cell[] {
  const out: Cell[] = [];
  const watch =
    "r.on('error', () => {}); stream.finished(r, (e) => console.log('CB', e && e.message));";
  const places = { ...WHEN, top: (act: string) => act };
  for (const [when, at] of Object.entries(places)) {
    for (const [on, create] of Object.entries(FINISHED_ON))
      for (const [act, code] of Object.entries(FINISHED))
        out.push({
          id: `finished:${when}:${on}/${act}`,
          code: `const stream = require('stream'); ${create} ${watch} ${at(code)}`,
        });
    for (const [name, value] of Object.entries({
      null: 'null',
      undefined: 'undefined',
      object: '{}',
      number: '5',
      emitter: "new (require('events'))()",
    }))
      out.push({
        id: `finished:${when}:argument/${name}`,
        code: `const stream = require('stream'); ${at(`try { stream.finished(${value}, () => console.log('CB')); console.log('returned') } catch (e) { console.log('T', e.code) }`)}`,
      });
    out.push({
      id: `finished:${when}:callback/number`,
      code: `const stream = require('stream'); const r = new stream.PassThrough(); ${at("try { stream.finished(r, 5); console.log('returned') } catch (e) { console.log('T', e.code) }")}`,
    });
  }
  return out;
}

/** A throw in a microtask of an 'exit' listener beside a rejection there. */
const EXIT_THROWS: Readonly<Record<string, string>> = {
  rejectThenThrow: 'Promise.reject(1); THROW',
  throwThenReject: 'THROW Promise.reject(1);',
  throwOnly: 'THROW',
  twoThrows: 'THROW THROW',
  nested: 'queueMicrotask(() => { Promise.reject(1); THROW });',
};
const EXIT_LISTENERS: Readonly<Record<string, string>> = {
  none: '',
  code: "process.on('unhandledRejection', () => { console.log('UR'); process.exitCode = 9 });",
  file: "process.on('unhandledRejection', () => { require('fs').writeFileSync('w', '1') });",
  uncaught: "process.on('uncaughtException', () => { console.log('UE'); process.exitCode = 8 });",
};
function exitThrowCells(): Cell[] {
  const out: Cell[] = [];
  for (const [order, shape] of Object.entries(EXIT_THROWS))
    for (const [listener, setup] of Object.entries(EXIT_LISTENERS))
      for (const [preset, code] of Object.entries({ unset: '', zero: '0', four: '4' }))
        out.push({
          id: `exitThrow:${order}/${listener}:${preset}`,
          code: `${code === '' ? '' : `process.exitCode = ${code};`} ${setup} process.on('exit', () => { ${shape.replaceAll('THROW', "queueMicrotask(() => { throw new Error('late') });")} });`,
        });
  return out;
}

/** The states of `READABLE_STATES` at an explicit `process.exit(0)` from a timer. */
function readableExplicitCells(): Cell[] {
  const out: Cell[] = [];
  for (const [state, setup] of Object.entries(READABLE_STATES))
    for (const [action, act] of Object.entries(STREAM_ACTIONS))
      out.push({
        id: `stream:explicit:${state}/${action}`,
        code: `const stream = require('stream'); ${setup} process.on('exit', () => { ${END} ${act} }); setTimeout(() => process.exit(0), 5);`,
        lanes: ['e'],
      });
  return out;
}

function lateCells(): Cell[] {
  const out: Cell[] = [];
  for (const [first, at] of Object.entries(FIRST))
    for (const [late, shape] of Object.entries(LATE))
      for (const [fail, how] of Object.entries(FAILS))
        for (const code of ['0', '7']) {
          const act = shape.replace('SET', `process.exitCode = ${code}`).replace('FAIL', how);
          out.push({
            id: `late:${first}/${late}:${fail}:${code}`,
            code: at.includes('LATE') ? at.replace('LATE', act) : `${act}; ${at}`,
          });
        }
  for (const [name, hook] of Object.entries({
    sets: 'process.exitCode = 0',
    sets7: 'process.exitCode = 7',
    exits: 'process.exit(6)',
    throws: "throw new Error('hook')",
  }))
    for (const [first, at] of Object.entries(FIRST))
      out.push({
        id: `late:hook:${name}/${first}`,
        code: `Error.prepareStackTrace = (e) => { ${hook}; return String(e) }; ${at.replace('LATE', '')}`,
        fullStderr: true,
      });
  return out;
}

/** Every cell: `{ id, code }`, id `<place>/<action>`; `fullStderr` compares all of it. */
export interface Cell {
  readonly id: string;
  readonly code: string;
  /** The lanes it runs in; both when absent. */
  readonly lanes?: readonly Lane[];
  readonly fullStderr?: boolean;
}

export type Lane = 'e' | 'file';

export interface Observed {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  /** `file` lane: the files besides `p.js`, name → contents. */
  readonly files?: Readonly<Record<string, string>>;
}

export type Outcome = Observed | { readonly termination: string | undefined };

/**
 * Not compared: `exit()` in a listener whose `_exiting` always reads false re-enters
 * `exit()` until a `RangeError`, in Node too; the line count is the stack's depth.
 */
const RECURSIVE: ReadonlySet<string> = new Set(['getter/exit', 'deletedInListener/exit']);

export function cells(): Cell[] {
  const out: Cell[] = [];
  for (const [place, at] of Object.entries(PLACES))
    for (const [action, [setup, act]] of Object.entries(ACTIONS)) {
      const id = `${place}/${action}`;
      if (!RECURSIVE.has(id)) out.push({ id, code: `${PRELUDE} ${setup} ${at(act)}` });
    }
  for (const [name, target] of Object.entries(SWAPPED))
    for (const action of SWAP_ACTIONS) {
      const [setup, act] = ACTIONS[action] ?? ['', ''];
      const inner = swapped(target, act);
      out.push({ id: `swapTop:${name}/${action}`, code: `${PRELUDE} ${setup} ${inner}` });
      out.push({
        id: `swapInListener:${name}/${action}`,
        code: `${PRELUDE} ${setup} ${PLACES.natural?.(inner) ?? ''}`,
      });
    }
  for (const [place, at] of Object.entries(PLACES))
    for (const [api, call] of Object.entries(TASK_APIS))
      for (const [kind, callback] of Object.entries(TASK_CALLBACKS)) {
        if (WASM_AT_TOP(place, api)) continue;
        out.push({
          id: `${place}/task:${api}:${kind}`,
          code: `${PRELUDE} ${at(call.replaceAll('%', callback))}`,
        });
      }
  for (const [when, at] of Object.entries(PENDING))
    for (const api of PENDING_APIS)
      for (const [kind, callback] of Object.entries(TASK_CALLBACKS))
        out.push({
          id: `pending:${when}/task:${api}:${kind}`,
          code: `${PRELUDE} ${at((TASK_APIS[api] ?? '').replaceAll('%', callback))}`,
        });
  for (const [held, prefix] of Object.entries(HELD))
    for (const [api, promise] of Object.entries(SETTLED_BY))
      for (const [name, at] of Object.entries(CONTINUATIONS))
        out.push({ id: `settled:${held}:${api}/${name}`, code: `${prefix} ${at(promise)}` });
  for (const { file, cells: classes = {} } of SITES) {
    const base = (file.split('/').at(-1) ?? file).replace(/\.ts$/, '');
    for (const [name, act] of Object.entries(classes))
      for (const [place, at] of Object.entries(SITE_PLACES))
        out.push({
          id: `site:${place}/${base}:${name}`,
          code: `${SITE_PRELUDE} ${at(act)}`,
          ...(place === 'exit' ? {} : { lanes: ['e'] }),
        });
  }
  for (const [state, setup] of Object.entries(STREAM_STATES))
    for (const [action, act] of Object.entries(STREAM_ACTIONS))
      for (const clear of ['exit', 'cleared'])
        out.push({
          id: `stream:${clear}:${state}/${action}`,
          code: `const stream = require('stream'); ${setup} process.on('exit', () => { ${clear === 'cleared' ? 'process._exiting = false; ' : ''}${END} ${act} });`,
          lanes: ['e'],
        });
  out.push(
    ...readableExplicitCells(),
    ...lateCells(),
    ...thrownCells(),
    ...exitThrowCells(),
    ...attachedCells(),
    ...finishedCells(),
  );
  const requires = "const stream = require('stream');";
  for (const [shape, at] of Object.entries(POISONED))
    for (const [name, poison] of Object.entries(POISONS))
      out.push({ id: `poison:${shape}/${name}`, code: at(poison), fullStderr: true });
  for (const [name, code] of Object.entries(TERMINAL_SHAPES))
    out.push({ id: `terminal/${name}`, code: `${requires} ${code}`, fullStderr: true });
  return out;
}

/** The sinks one cell observes; a blocker is any sink where `main` is Node's and head is not. */
export const SINKS = ['stdout', 'stderr', 'exitCode', 'files', 'termination'] as const;

/**
 * What a cell observes: stdout, the exit code, and of stderr the first `…Error…` line (or
 * '') — with `full`, all of it but the location header, the stack frames, the version and the
 * run's directory.
 */
export function observe(
  r: { stdout: string; stderr: string; exitCode: number | null },
  files?: Readonly<Record<string, string>>,
  full?: { readonly dir: string },
): Observed {
  const line = full
    ? r.stderr
        .replaceAll(full.dir, '<dir>')
        .replace(/Node\.js v[\d.]+/g, 'Node.js v')
        // V8's message location: the isolate prints none for a file (compat process.md).
        .replace(/^\n?[^\n]*:\d+\n[^\n]*\n *\^+\n\n?/, '')
        .split('\n')
        .filter((l) => !/^\s+at /.test(l))
        .join('\n')
    : (r.stderr.split('\n').find((l) => /^[\w$.]*Error\b/.test(l)) ?? (r.stderr === '' ? '' : '?'));
  return { stdout: r.stdout, stderr: line, exitCode: r.exitCode, ...(files ? { files } : {}) };
}

/** Live Node, in a fresh directory: `-e <code>` or `node p.js`. */
export function runNode(code: string, lane: Lane, fullStderr = false): Observed {
  const dir = mkdtempSync(join(tmpdir(), 'exit-diff-'));
  try {
    if (lane === 'file') writeFileSync(join(dir, 'p.js'), code);
    const argv = lane === 'e' ? ['-e', code] : ['p.js'];
    const r = spawnSync(process.execPath, argv, { cwd: dir, encoding: 'utf8', timeout: 10_000 });
    const files: Record<string, string> = {};
    if (lane === 'file')
      for (const name of readdirSync(dir).sort())
        if (name !== 'p.js') files[name] = readFileSync(join(dir, name), 'utf8');
    return observe(
      { stdout: r.stdout, stderr: r.stderr, exitCode: r.status },
      lane === 'file' ? files : undefined,
      fullStderr ? { dir: realpathSync(dir) } : undefined,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface Api {
  runCode(
    code: string,
    options: { timeoutMs: number },
  ): Promise<{ stdout: string; stderr: string; exitCode: number | null; termination?: string }>;
  createSandbox(): Promise<{
    writeFile(path: string, data: string): Promise<void>;
    exec(
      path: string,
      options: { timeoutMs: number },
    ): Promise<{ stdout: string; stderr: string; exitCode: number | null; termination?: string }>;
    list(): Promise<readonly { name: string; type: string }[]>;
    readFile(path: string): Promise<Uint8Array>;
    destroy(): Promise<void>;
  }>;
}

/** One `@riftydev/isolate-host` build: `runCode`, or a sandbox's `exec` and its files after. */
export async function runRifty(
  api: Api,
  code: string,
  lane: Lane,
  fullStderr = false,
): Promise<Outcome> {
  const full = fullStderr ? { dir: '/workspace' } : undefined;
  if (lane === 'e') {
    const r = await api.runCode(code, { timeoutMs: 5000 });
    return r.exitCode === null ? { termination: r.termination } : observe(r, undefined, full);
  }
  const sb = await api.createSandbox();
  try {
    await sb.writeFile('p.js', code);
    const r = await sb.exec('p.js', { timeoutMs: 5000 });
    if (r.exitCode === null) return { termination: r.termination };
    const files: Record<string, string> = {};
    for (const e of [...(await sb.list())].sort((a, b) => (a.name < b.name ? -1 : 1)))
      if (e.type === 'file' && e.name !== 'p.js')
        files[e.name] = new TextDecoder().decode(await sb.readFile(e.name));
    return observe(r, files, full);
  } finally {
    await sb.destroy();
  }
}
