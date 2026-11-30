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
 * established; a drain race not excluded; GC not supported by 0 of 360. The cells stay strict: a
 * red that reproduces is a bug (`backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc`).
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

/** Every cell: `{ id, code }`, id `<place>/<action>`; `fullStderr` compares all of it. */
export interface Cell {
  readonly id: string;
  readonly code: string;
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
  for (const [held, prefix] of Object.entries(HELD))
    for (const [api, promise] of Object.entries(SETTLED_BY))
      for (const [name, at] of Object.entries(CONTINUATIONS))
        out.push({ id: `settled:${held}:${api}/${name}`, code: `${prefix} ${at(promise)}` });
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
