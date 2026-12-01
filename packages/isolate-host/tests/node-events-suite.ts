/**
 * Node v24.16.0's own `node:events` tests (`fixtures/node-events/parallel/`, with a `test/common`
 * subset) as the carrier of unit E (ADR-0580): each file
 * run as `node parallel/<file>` by live Node and by a rifty host over the same files; the outcome
 * (exit code, stdout, stderr masked) must be Node's but the declared rows. Shared by the isolate
 * test and the browser-host specs.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SUITE_DIR = fileURLToPath(new URL('./fixtures/node-events/', import.meta.url));

export interface SuiteOutcome {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Files of `parallel/` not run, each with its reason (Node needs a flag rifty has no counterpart for). */
export const NOT_RUN: Readonly<Record<string, string>> = {
  'test-events-on-async-iterator.js':
    "`// Flags: --expose-internals`: `require('internal/event_target')` (Node's internals; no guest module)",
  'test-events-static-geteventlisteners.js':
    "`// Flags: --expose-internals`: `require('internal/event_target')` (Node's internals; no guest module)",
};

/**
 * `// Flags: --no-warnings` files: Node runs them without its warning printer; rifty's `node` takes
 * no `--no-warnings` (`runtime-js/spawn-node-eval-arg`), so a host runs them without it and their
 * stderr holds the warnings Node would print. Exit code and stdout are compared; stderr is not.
 */
export const STDERR_DECLARED: Readonly<Record<string, string>> = {
  'test-event-emitter-max-listeners-warning-for-null.js': '--no-warnings',
  'test-event-emitter-max-listeners-warning-for-symbol.js': '--no-warnings',
  'test-event-emitter-max-listeners-warning.js': '--no-warnings',
  'test-events-once.js': '--no-warnings',
};

export type SuiteHost = 'isolate' | 'workbench' | 'sdk';
/**
 * A file whose outcome on a host is not Node's for a reason outside `node:events`, each with its
 * owner; pinned by a marker of rifty's stderr and a failing exit while the reason holds.
 */
export interface Declared {
  readonly owner: string;
  readonly stderr: string;
  /** A stdout marker where the failure prints there (`test/common`'s mustCall report). */
  readonly stdout?: string;
}
const OUTSIDE: Readonly<Record<string, Declared>> = {
  'test-event-emitter-errors.js': {
    // `util.inspect.custom` is undefined: the throwing custom inspector is a key `undefined` never
    // called, so the message is `({ message: 'Error!', undefined: [Function: undefined] })`, not
    // Node's `([object Object])` fallback.
    owner: 'runtime-js/util-surface-completions (`util.inspect.custom` undefined)',
    stderr: 'Unhandled error. ([object Object])',
  },
  'test-event-emitter-no-error-provided-to-error-event.js': {
    owner: 'runtime-js/node-domain-module (`node:domain` ❌)',
    stderr: "Cannot find module 'domain'",
  },
  'test-eventemitter-asyncresource.js': {
    owner: 'runtime-js/async-hooks-silent-stubs (`AsyncResource#asyncId`)',
    stderr: 'NotImplementedError: Not implemented: async_hooks.AsyncResource.asyncId',
  },
};
/** Both browser hosts (Workbench, SDK). */
const AL =
  "runtime-js/stream-core-abort-listeners-host-event-target (AL, the user's: a host EventTarget has none of Node's internals)";
const BROWSER: Readonly<Record<string, Declared>> = {
  ...OUTSIDE,
  'test-event-emitter-prepend.js': {
    owner: 'runtime-js/stream-core-node-sources (8c-b: legacy `Stream.prototype.pipe`, goal I3)',
    stderr: 'r.pipe is not a function',
  },
  'test-events-getmaxlisteners.js': { owner: AL, stderr: 'at getMaxListeners' },
  'test-events-once.js': { owner: AL, stderr: 'at catchesErrorsWithAbortSignal' },
  'test-event-capture-rejections.js': {
    owner:
      'runtime-js/browser-unhandled-rejection-lost-after-handler (a rejection after the test’s listener churn is lost)',
    stderr: '',
    stdout: 'Mismatched',
  },
  'test-events-add-abort-listener.mjs': {
    owner: 'runtime-js/node-test-runner-built-in (`node:test` absent on browser hosts)',
    stderr: "Built-in 'node:test' is not implemented",
  },
};
export const DECLARED: Readonly<Record<SuiteHost, Readonly<Record<string, Declared>>>> = {
  isolate: {
    ...OUTSIDE,
    'test-event-capture-rejections.js': {
      owner: 'runtime-js/isolate-unhandled-rejection-listener-args (the reason is a copy)',
      stderr: 'AssertionError: {} === {}',
    },
    'test-events-add-abort-listener.mjs': {
      owner: 'ADR-0568 (`isolate-host.esm`: no ES modules in the isolate)',
      stderr: 'Not implemented: isolate-host.esm',
    },
  },
  workbench: BROWSER,
  sdk: BROWSER,
};

/** Every vendored test file, sorted. */
export const TEST_FILES: readonly string[] = readdirSync(join(SUITE_DIR, 'parallel')).sort();
export const RUN: readonly string[] = TEST_FILES.filter((f) => !(f in NOT_RUN));

/** Node's `// Flags:` of a test file (live Node gets them on its command line; the vendored `common` does not re-spawn). */
export function flagsOf(file: string): string[] {
  const head = readFileSync(join(SUITE_DIR, 'parallel', file), 'utf8')
    .split('\n')
    .slice(0, 3);
  const line = head.find((l) => l.startsWith('// Flags:'));
  return line === undefined ? [] : line.slice('// Flags:'.length).trim().split(/\s+/);
}

/** The suite's files, relative path → bytes (the host's snapshot). */
export function suiteFiles(): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      if (e.isDirectory()) walk(path);
      else files.set(relative(SUITE_DIR, path), new Uint8Array(readFileSync(path)));
    }
  };
  walk(SUITE_DIR);
  return files;
}

/** Live Node over the suite dir, with the file's flags. */
export function inNodeSuite(file: string): SuiteOutcome {
  const r = spawnSync(process.execPath, [...flagsOf(file), `parallel/${file}`], {
    cwd: SUITE_DIR,
    // No inherited FORCE_COLOR (Playwright sets it): Node's output as a program's, uncoloured.
    env: {},
    encoding: 'utf8',
    timeout: 60_000,
  });
  return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** pid, the suite's absolute dir and the warning hint's argv0 masked. */
export function masked(o: SuiteOutcome, file: string, root: string): SuiteOutcome {
  const mask = (s: string): string =>
    s
      .split(root)
      .join('<suite>/')
      .replace(/\((?:node|rifty):\d+\)/g, '(node:<pid>)')
      .replace(/Use `(?:node|rifty) --trace-warnings/g, 'Use `node --trace-warnings')
      // node:test reporter durations.
      .replace(/\(\d+(?:\.\d+)?ms\)/g, '(<ms>)')
      .replace(/duration_ms \d+(?:\.\d+)?/g, 'duration_ms <ms>');
  return {
    exitCode: o.exitCode,
    stdout: mask(o.stdout),
    stderr: file in STDERR_DECLARED ? '<declared>' : mask(o.stderr),
  };
}

/** Unit E's events parity programs (`tools/node-parity-runner/cases/events/`), replayed per host. */
export const ROW_PROGRAMS = [
  'surface',
  'shape-mode-store',
  'capture-rejections',
  'on-iterator',
  'unhandled-error',
  'unhandled-typed-array',
  'max-listeners-warning',
  'remove-all-listeners',
  'intrinsics-replaced',
  'function-names',
  'emitter-constructor-names',
  'intrinsics-reached',
  'process-util-replaced',
  'inspect-intrinsics-replaced',
  'max-listeners-emitter-types',
  'object-prototype-polluted',
] as const;

/**
 * Row programs that are no parity case: the in-process parity host cannot run them (its tsx
 * transform gives every rifty module esbuild's `__name`, whose descriptor inherits
 * `Object.prototype`; shipped bundles carry none but the generated file's, which io's
 * `node-events-bindings.test.ts` holds in-process).
 */
const HOST_ROW_PROGRAMS: Readonly<Record<string, string>> = {
  'object-prototype-polluted': 'fixtures/node-events-rows/object-prototype-polluted.cjs',
};

/** A case's program: its `code`, or a `node-cli-eval` case's `-e` source. */
export async function rowProgram(name: string): Promise<string> {
  const file = HOST_ROW_PROGRAMS[name];
  if (file !== undefined) return readFileSync(new URL(file, import.meta.url), 'utf8');
  const c = (
    (await import(`../../../tools/node-parity-runner/cases/events/${name}.case.ts`)) as {
      default: {
        kind?: string;
        code: string;
        nodeCliEval?: { sequential: { nodeArgv: string[] }[] };
      };
    }
  ).default;
  return c.kind === 'node-cli-eval'
    ? (c.nodeCliEval?.sequential[0]?.nodeArgv[1] as string)
    : c.code;
}

/** Live `node <name>.cjs` over `code` in a fresh directory. */
export function inNodeProgram(name: string, code: string): SuiteOutcome {
  const dir = mkdtempSync(join(tmpdir(), 'node-events-row-'));
  try {
    writeFileSync(join(dir, `${name}.cjs`), code);
    const r = spawnSync(process.execPath, [`${name}.cjs`], {
      cwd: dir,
      env: {},
      encoding: 'utf8',
      timeout: 60_000,
    });
    return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Stack-header guard (ADR-0580; owner runtime-js/realm-default-prepare-stack-trace): Node's
 * `ERR_*` set `message` after `super()`; a rifty guest realm fixes the `stack` header before that,
 * so it reads the bare class name where Node formats lazily. Each row: header, then `message`,
 * `code` (and `context`) — the latter must equal Node's on every host; the header is pinned.
 */
export const STACK_HEADER_PROGRAM = `const events = require('events');
const rows = [
  () => events.getMaxListeners({}),
  () => new events().on('x', 1),
  () => new events().setMaxListeners(-1),
  () => new events().emit('error', 'str'),
];
for (const f of rows) {
  try { f(); } catch (e) {
    console.log(JSON.stringify([e.stack.split('\\n')[0], e.message, e.code, e.context]));
  }
}
`;

/** Rows of the program's stdout: [header, message, code, context]. */
export const stackHeaderRows = (stdout: string): unknown[][] =>
  stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as unknown[]);

/**
 * Declared program rows (not Node's for a reason outside node:events, each with its owner): rifty's
 * stdout pinned on every guest host, Node's checked against live Node. A row goes red when its
 * owner lands; the fixer moves it to the programs compared equal.
 */
export interface DeclaredRow {
  readonly owner: string;
  readonly code: string;
  readonly rifty: string;
  readonly node: string;
  /** The hosts it is declared on (default: every guest host; elsewhere it is not run). */
  readonly hosts?: readonly ('isolate' | 'browser' | 'sdk' | 'workbench')[];
  /** rifty's exit code (default 0; Node's is 0). */
  readonly exitCode?: number;
  /** A text rifty's stderr holds. */
  readonly stderr?: string;
}
/** The rows declared on `host` (`browser` = the SDK and Workbench). */
export const declaredRows = (host: 'isolate' | 'sdk' | 'workbench'): [string, DeclaredRow][] =>
  Object.entries(DECLARED_ROWS).filter(
    ([, r]) =>
      r.hosts === undefined ||
      r.hosts.includes(host) ||
      (host !== 'isolate' && r.hosts.includes('browser')),
  );
export const DECLARED_ROWS: Readonly<Record<string, DeclaredRow>> = {
  // The constructor names a MaxListeners warning prints (`[<Ctor>]`) of rifty's fs streams and
  // stdio (PR #482 review round 2, nit 4). Node's stdio class depends on the fd: the isolate's
  // oracle (`nodeEval`) ignores stdin (`ReadStream`), the browser rows' (`inNodeProgram`) pipes it.
  'ctor-names-fs-streams-stdio': {
    owner:
      '9r, 9w runtime-js/fs-read-stream-node-source, fs-write-stream-node-source (Node’s internal/fs/streams classes) and runtime-js/process-stdio-writable-end-surface (stdio classes by fd type)',
    hosts: ['isolate'],
    code: "const fs = require('fs');\nfs.writeFileSync('ctor-names.txt', 'x');\nconst r = fs.createReadStream('ctor-names.txt');\nconst w = fs.createWriteStream('ctor-names-out.txt');\nconsole.log(r.constructor.name, w.constructor.name, process.stdout.constructor.name, process.stdin.constructor.name);\nr.destroy();\nw.destroy();\n",
    rifty: 'FileReadStream FileWriteStream EventEmitter NodeStdinEmitter\n',
    node: 'ReadStream WriteStream Socket ReadStream\n',
  },
  'ctor-names-fs-streams-stdio-browser': {
    owner:
      '9r, 9w runtime-js/fs-read-stream-node-source, fs-write-stream-node-source (Node’s internal/fs/streams classes) and runtime-js/process-stdio-writable-end-surface (stdio classes by fd type)',
    hosts: ['browser'],
    code: "const fs = require('fs');\nfs.writeFileSync('ctor-names.txt', 'x');\nconst r = fs.createReadStream('ctor-names.txt');\nconst w = fs.createWriteStream('ctor-names-out.txt');\nconsole.log(r.constructor.name, w.constructor.name, process.stdout.constructor.name, process.stdin.constructor.name);\nr.destroy();\nw.destroy();\n",
    rifty: 'FileReadStream FileWriteStream EventEmitter NodeStdinEmitter\n',
    node: 'ReadStream WriteStream Socket Socket\n',
  },
  // Node's `ERR_UNHANDLED_ERROR` message inspects the value: rifty's inspect prints no symbol keys.
  'unhandled-error-symbol-key': {
    owner: 'runtime-js/util-surface-completions (inspect of symbol keys)',
    code: "const E = require('events');\ntry { new E().emit('error', { [Symbol('a')]: 1 }); } catch (e) { console.log(e.message); }\n",
    rifty: 'Unhandled error. ({})\n',
    node: 'Unhandled error. ({ Symbol(a): 1 })\n',
  },
  // A host `EventTarget`'s brand is its prototype chain (variant A); Node reads
  // `constructor[kIsEventTarget]` of its own class (the isolate binds Node's: equal there). Same
  // in-process (parity runner, PR #482 review round 1 nit 4).
  'host-event-target-brand': {
    owner:
      'runtime-js/stream-core-abort-listeners-host-event-target (the host EventTarget has none of Node’s internals; the user’s question)',
    hosts: ['browser'],
    code: "const E = require('events');\nconst r = (f) => { try { return String(f()); } catch (e) { return e.code; } };\nconst et = new EventTarget(); et.constructor = null;\nconsole.log(r(() => E.setMaxListeners(3, et)), r(() => E.getMaxListeners(et)));\nconst o = { constructor: EventTarget };\nconsole.log(r(() => E.setMaxListeners(2, o)), r(() => E.getMaxListeners(o)));\n",
    rifty: 'undefined 3\nERR_INVALID_ARG_TYPE ERR_INVALID_ARG_TYPE\n',
    node: 'undefined 10\nundefined 2\n',
  },
  // A captured rejection's `'error'` is a `process.nextTick` queued inside a promise job: rifty runs
  // it before the later promise jobs, Node once the microtask queue is empty.
  'capture-rejection-order': {
    owner:
      'runtime-js/next-tick-order-as-node (a tick queued in a promise job runs before later promise jobs)',
    code: "const E = require('events');\nconst log = [];\nconst e = new E({ captureRejections: true });\ne.on('error', (err) => log.push('error:' + err));\ne.on('x', async () => { throw 'r'; });\ne.emit('x');\nlog.push('tick');\nlet p = Promise.resolve();\nfor (let i = 0; i < 4; i++) p = p.then(() => log.push('m' + i));\nsetTimeout(() => console.log(log.join(' ')), 5);\n",
    rifty: 'tick error:r m0 m1 m2 m3\n',
    node: 'tick m0 m1 m2 m3 error:r\n',
  },
  // What the four gated files (`pnpm check:primordials-only`) do not cover (PR #482 review round 3, S2):
  // rifty's `AsyncResource#runInAsyncScope` and `process.nextTick`/`emitWarning` read intrinsics live.
  'async-resource-emit-apply-replaced': {
    owner: 'runtime-js/post-guest-paths-use-replaceable-intrinsics (AsyncResource)',
    code: "const { EventEmitterAsyncResource: R } = require('events');\nconst r = new R({ name: 'r' });\nconst saved = Function.prototype.apply;\nFunction.prototype.apply = function () { throw new Error('guest apply'); };\nlet out;\ntry { out = r.emit('x'); } catch (e) { out = 'throws ' + e.message; }\nFunction.prototype.apply = saved;\nconsole.log(out);\n",
    rifty: 'throws guest apply\n',
    node: 'false\n',
  },
  'max-listeners-push-replaced': {
    owner: 'runtime-js/post-guest-paths-use-replaceable-intrinsics (process.emitWarning, nextTick)',
    code: "const EE = require('events');\nconst e = new EE().setMaxListeners(1);\ne.on('x', () => {});\nprocess.removeAllListeners('warning');\nprocess.on('warning', () => {});\nconst saved = Array.prototype.push;\nArray.prototype.push = () => { throw new Error('guest push'); };\nlet out = 'ok';\ntry { e.on('x', () => {}); } catch (x) { out = 'throws ' + x.message; }\nArray.prototype.push = saved;\nconsole.log(out);\n",
    rifty: 'throws guest push\n',
    node: 'ok\n',
  },
  'captured-rejection-push-replaced': {
    hosts: ['isolate', 'sdk'],
    owner: 'runtime-js/post-guest-paths-use-replaceable-intrinsics (process.nextTick)',
    code: "const EE = require('events');\nconst e = new EE({ captureRejections: true });\nconst out = [];\nlet n = 0;\ne.on('error', (err) => { out[n++] = 'error ' + err.message; });\nprocess.on('uncaughtException', (err) => { out[n++] = 'uncaught ' + err.message; });\nprocess.on('unhandledRejection', (err) => { out[n++] = 'unhandled ' + err.message; });\ne.on('x', async () => { throw new Error('r'); });\nconst saved = Array.prototype.push;\ne.emit('x');\nArray.prototype.push = () => { throw new Error('guest push'); };\nsetTimeout(() => {}, 5);\nPromise.resolve().then(() => Promise.resolve()).then(() => {}).then(() => {}).then(() => { Array.prototype.push = saved; });\nsetTimeout(() => console.log(out.join('; ')), 20);\n",
    rifty: 'unhandled guest push\n',
    node: 'error r\n',
  },
  // The Workbench's process lifecycle reads `push` itself: a fatal, no stdout.
  'captured-rejection-push-replaced-workbench': {
    hosts: ['workbench'],
    owner:
      'runtime-js/post-guest-paths-use-replaceable-intrinsics (process.nextTick, node-program-lifecycle)',
    code: "const EE = require('events');\nconst e = new EE({ captureRejections: true });\nconst out = [];\nlet n = 0;\ne.on('error', (err) => { out[n++] = 'error ' + err.message; });\nprocess.on('uncaughtException', (err) => { out[n++] = 'uncaught ' + err.message; });\nprocess.on('unhandledRejection', (err) => { out[n++] = 'unhandled ' + err.message; });\ne.on('x', async () => { throw new Error('r'); });\nconst saved = Array.prototype.push;\ne.emit('x');\nArray.prototype.push = () => { throw new Error('guest push'); };\nsetTimeout(() => {}, 5);\nPromise.resolve().then(() => Promise.resolve()).then(() => {}).then(() => {}).then(() => { Array.prototype.push = saved; });\nsetTimeout(() => console.log(out.join('; ')), 20);\n",
    rifty: '',
    exitCode: 1,
    stderr: 'guest push',
    node: 'error r\n',
  },
  // The other way: Node's internal inspect reads `Array.prototype.includes` live, rifty's does not.
  'max-listeners-includes-replaced': {
    owner:
      'runtime-js/post-guest-paths-use-replaceable-intrinsics (the util binding: rifty’s inspect)',
    code: "const EE = require('events');\nconst e = new EE().setMaxListeners(1);\ne.on('x', () => {});\nprocess.emitWarning = () => {};\nconst saved = Array.prototype.includes;\nArray.prototype.includes = () => { throw new Error('guest includes'); };\nlet out = 'ok';\ntry { e.on('x', () => {}); } catch (x) { out = 'throws ' + x.message; }\nArray.prototype.includes = saved;\nconsole.log(out);\n",
    rifty: 'ok\n',
    node: 'throws guest includes\n',
  },
  // rifty's inspect (the util binding) reads intrinsics live: Node's events then prints the bare value.
  'unhandled-error-includes-replaced': {
    owner:
      'runtime-js/post-guest-paths-use-replaceable-intrinsics (the util binding: rifty’s inspect)',
    code: "const EE = require('events');\nconst saved = String.prototype.includes;\nString.prototype.includes = () => { throw new Error('guest includes'); };\nlet out;\ntry { new EE().emit('error', 'str'); } catch (e) { out = e.message; }\nString.prototype.includes = saved;\nconsole.log(out);\n",
    rifty: 'Unhandled error. (str)\n',
    node: "Unhandled error. ('str')\n",
  },
  // The emitter forms Node's inspect prints by type, tag or through a Proxy, and chains that do not end
  // (rifty: the constructor's name; parity `max-listeners-emitter-types` has the forms equal to Node).
  'max-listeners-emitter-forms': {
    owner: 'runtime-js/inspect-default-format-gaps (MaxListeners emitter names)',
    code: "const EE = require('events');\nconst lines = [];\nprocess.emitWarning = (w) => lines.push(/added to (.*?)\\. MaxListeners/s.exec(w.message)[1].split('\\n')[0]);\nconst mix = (o) => {\n  for (const k of Reflect.ownKeys(EE.prototype)) {\n    const d = Object.getOwnPropertyDescriptor(EE.prototype, k);\n    if (k !== 'constructor') Object.defineProperty(o, k, { ...d, configurable: true, enumerable: false });\n  }\n  EE.call(o);\n  return o;\n};\nconst row = (name, f) => {\n  lines.length = 0;\n  let out = 'ok';\n  try {\n    const e = f();\n    e.setMaxListeners(1);\n    e.on('x', () => {});\n    e.on('x', () => {});\n  } catch (x) { out = 'throws ' + x.message; }\n  console.log(name + ':', out, lines.join());\n};\nrow('static name throws', () => new (class A extends EE { static get name() { throw new Error('nm'); } })());\nrow('toStringTag', () => new (class A extends EE { get [Symbol.toStringTag]() { return 'Tag'; } })());\nrow('RegExp', () => mix(/x/));\nrow('Map subclass', () => mix(new (class M2 extends Map {})()));\nrow('Set subclass', () => mix(new (class S2 extends Set {})()));\nrow('Promise subclass', () => mix(new (class P2 extends Promise {})(() => {})));\nrow('Buffer', () => mix(Buffer.from('ab')));\nrow('generator', () => mix((function* () {})()));\nrow('Math', () => mix(Object.create(Math)));\nrow('null-prototype Array', () => mix(Object.setPrototypeOf([1], null)));\nrow('null-prototype Map', () => mix(Object.setPrototypeOf(new Map(), null)));\nrow('null-prototype Date', () => mix(Object.setPrototypeOf(new Date(0), null)));\nrow('null-prototype RegExp', () => mix(Object.setPrototypeOf(/x/, null)));\nrow('null-prototype Error', () => mix(Object.setPrototypeOf(new Error('m'), null)));\nrow('null-prototype function', () => mix(Object.setPrototypeOf(function f() {}, null)));\nrow('RegExp subclass', () => mix(new (class R2 extends RegExp {})('x')));\nrow('Map iterator', () => mix(new Map().entries()));\nrow('Set iterator', () => mix(new Set().values()));\nrow('Array iterator', () => mix([][Symbol.iterator]()));\nrow('JSON', () => mix(Object.create(JSON)));\nrow('Reflect', () => mix(Object.create(Reflect)));\nrow('Atomics', () => mix(Object.create(Atomics)));\nrow('EventTarget', () => mix(new EventTarget()));\nrow('Event', () => mix(new Event('e')));\nrow('chain of an emitter cut at null', () => Object.setPrototypeOf(new EE(), Object.setPrototypeOf(mix(Object.create(null)), null)));\nrow('name.toString throws', () => new (class A extends EE { static name = { toString() { throw new Error('ts'); } }; })());\nconst cyclic = (target) => { const p = new Proxy(target, { getPrototypeOf: () => p }); return p; };\nconst endless = (target) => new Proxy(target, { getPrototypeOf: () => endless({}) });\nrow('own constructor, a bound function', () => Object.assign(new EE(), { constructor: EE.bind(null) }));\nrow('a bound function as F.prototype.constructor', () => {\n  function F() { EE.call(this); }\n  Object.setPrototypeOf(F.prototype, EE.prototype);\n  F.prototype.constructor = F.bind(null);\n  return new F();\n});\nrow('a bound class as K.prototype.constructor', () => {\n  class K extends EE {}\n  K.prototype.constructor = K.bind();\n  return new K();\n});\nrow('own constructor, another class bound', () => {\n  class K extends EE {}\n  class L extends EE {}\n  return Object.assign(new L(), { constructor: K.bind(null) });\n});\nrow('Proxy, its own prototype', () => cyclic(new (class K extends EE {})()));\nrow('Proxy, its own prototype, own constructor', () => cyclic(Object.assign(new EE(), { constructor: EE })));\nrow('Proxy, an endless chain', () => endless(new (class K extends EE {})()));\nlet traps = 0;\nrow('Proxy, throwing getPrototypeOf', () => new Proxy(new (class K extends EE {})(), { getPrototypeOf() { traps++; throw new Error('t'); } }));\nrow('Proxy, throwing constructor descriptor', () => new Proxy(new (class K extends EE {})(), { getOwnPropertyDescriptor(t, k) { if (k === 'constructor') { traps++; throw new Error('t'); } return Reflect.getOwnPropertyDescriptor(t, k); } }));\nconsole.log('traps', traps);\ntry { new EE().on('x', Object.create(null)); } catch (e) { console.log(e.message.slice(60)); }\n",
    rifty:
      'static name throws: ok [Object]\ntoStringTag: ok [A]\nRegExp: ok [RegExp]\nMap subclass: ok [M2]\nSet subclass: ok [S2]\nPromise subclass: ok [P2]\nBuffer: ok [Buffer]\ngenerator: ok [Object]\nMath: ok [Object]\nnull-prototype Array: ok [Object: null prototype]\nnull-prototype Map: ok [Object: null prototype]\nnull-prototype Date: ok [Object: null prototype]\nnull-prototype RegExp: ok [Object: null prototype]\nnull-prototype Error: ok [Object: null prototype]\nnull-prototype function: ok [Object: null prototype]\nRegExp subclass: ok [R2]\nMap iterator: ok [Object]\nSet iterator: ok [Object]\nArray iterator: ok [Object]\nJSON: ok [Object]\nReflect: ok [Object]\nAtomics: ok [Object]\nEventTarget: ok [EventTarget]\nEvent: ok [Event]\nchain of an emitter cut at null: ok [Object <Complex prototype>]\nname.toString throws: ok [Object]\nown constructor, a bound function: ok [EventEmitter]\na bound function as F.prototype.constructor: ok [EventEmitter]\na bound class as K.prototype.constructor: ok [bound K]\nown constructor, another class bound: ok [bound K]\nProxy, its own prototype: ok [Object]\nProxy, its own prototype, own constructor: ok [Object]\nProxy, an endless chain: ok [Object]\nProxy, throwing getPrototypeOf: ok [Object]\nProxy, throwing constructor descriptor: ok [Object]\ntraps 2\nObject: null prototype]\n',
    node: 'static name throws: throws nm \ntoStringTag: ok [A [Tag]]\nRegExp: ok /x/\nMap subclass: ok [M2 [Map]]\nSet subclass: ok [S2 [Set]]\nPromise subclass: ok [P2 [Promise]]\nBuffer: ok <Buffer 61 62, >\ngenerator: ok [Object [Generator]]\nMath: ok [Object [Math]]\nnull-prototype Array: ok [Array: null prototype]\nnull-prototype Map: ok [Map: null prototype]\nnull-prototype Date: ok [Date: null prototype]\nnull-prototype RegExp: ok [RegExp: null prototype] /x/\nnull-prototype Error: ok [Error: null prototype]\nnull-prototype function: ok [Function: null prototype]\nRegExp subclass: ok R2 /x/\nMap iterator: ok [Object [Map Iterator]]\nSet iterator: ok [Object [Set Iterator]]\nArray iterator: ok [Object [Array Iterator]]\nJSON: ok [Object [JSON]]\nReflect: ok [Object [Reflect]]\nAtomics: ok [Object [Atomics]]\nEventTarget: ok EventTarget\nEvent: ok Event\nchain of an emitter cut at null: ok [EventEmitter <Complex prototype>]\nname.toString throws: throws ts \nown constructor, a bound function: ok [bound EventEmitter]\na bound function as F.prototype.constructor: ok [bound F]\na bound class as K.prototype.constructor: ok [bound K]\nown constructor, another class bound: ok [L]\nProxy, its own prototype: ok [K]\nProxy, its own prototype, own constructor: ok [EventEmitter]\nProxy, an endless chain: ok [K]\nProxy, throwing getPrototypeOf: ok [K]\nProxy, throwing constructor descriptor: ok [K]\ntraps 0\nObject: null prototype] {}\n',
  },
  // Node names a built-in prototype by its `wellKnownPrototypes` before any `constructor` is read.
  'max-listeners-well-known-prototypes': {
    owner: 'runtime-js/inspect-default-format-gaps (MaxListeners emitter names)',
    code: "const EE = require('events');\nconst lines = [];\nprocess.emitWarning = (w) => lines.push(/added to (.*?)\\. MaxListeners/s.exec(w.message)[1].split('\\n')[0]);\nconst mix = (o) => {\n  for (const k of Reflect.ownKeys(EE.prototype)) {\n    const d = Object.getOwnPropertyDescriptor(EE.prototype, k);\n    if (k !== 'constructor') Object.defineProperty(o, k, { ...d, configurable: true, enumerable: false });\n  }\n  EE.call(o);\n  return o;\n};\nconst row = (name, f) => {\n  lines.length = 0;\n  let out = 'ok';\n  try {\n    const e = f();\n    e.setMaxListeners(1);\n    e.on('x', () => {});\n    e.on('x', () => {});\n  } catch (x) { out = 'throws ' + x.message; }\n  console.log(name + ':', out, lines.join());\n};\nconst around = (o, k, value, f) => {\n  const d = Object.getOwnPropertyDescriptor(o, k);\n  if (value === undefined) delete o[k];\n  else Object.defineProperty(o, k, { value, configurable: true, writable: true });\n  try { f(); } finally { if (d) Object.defineProperty(o, k, d); else delete o[k]; }\n};\nlet calls = 0;\nconst o1 = mix({}), o2 = mix({}), o3 = mix(new Map());\naround(Object, Symbol.hasInstance, () => { calls++; return false; }, () => row('Object[Symbol.hasInstance] replaced', () => o1));\nconsole.log('calls', calls);\naround(Object.prototype, 'constructor', undefined, () => row('Object.prototype.constructor deleted', () => o2));\naround(Map.prototype, 'constructor', function Guest() {}, () => row('Map.prototype.constructor replaced', () => o3));\n",
    rifty:
      'Object[Symbol.hasInstance] replaced: ok [Object <Complex prototype>]\ncalls 1\nObject.prototype.constructor deleted: ok [Object <Complex prototype>]\nMap.prototype.constructor replaced: ok [Object]\n',
    node: 'Object[Symbol.hasInstance] replaced: ok [Object]\ncalls 0\nObject.prototype.constructor deleted: ok [Object]\nMap.prototype.constructor replaced: ok [Map]\n',
  },
};
