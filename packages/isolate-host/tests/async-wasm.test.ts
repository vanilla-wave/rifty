/**
 * Async WebAssembly with nothing else pending (ADR-0529 in the isolate guest): Node holds the
 * process until `WebAssembly.compile`/`instantiate` settles and runs its continuation. Each row,
 * unchanged, by live Node v24.16.0 (`node <file>`, `node -e`), a sandbox `exec` and `runCode`.
 * Modules are built in-process (`fixtures/wasm/module-bytes.cjs`): `BIG` (12 MB) compiles for
 * longer than an unheld drain's idle window; `compile-chain` needs 1000 compile round trips,
 * whatever one costs. The oracle's fatal report goes through the declared projection
 * (`nodeFileExpected`: no `node:*` header, trailer `v24.0.0`; compat rows "Fatal report").
 * A row ending in an unhandled rejection keeps that promise in a global (`held`), Node's program
 * too: its subject is the hold, the continuation or the delivery, not the GC. Unheld, isolated-vm's
 * weak record loses the report to a GC (laverdet/isolated-vm#589): `isolated-vm-589.test.ts`.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  wasmPoisonContractSource,
  wasmSettleOrderSource,
} from '../../../tests/browser-unit/fixtures/host-async-keepalive-cases.ts';
import { nodeFileExpected } from '../../../tests/browser-unit/fixtures/node-file-programs.ts';
import { createSandbox, runCode } from '../src/index.ts';
import { nodeEval } from './support.ts';

const here = dirname(fileURLToPath(import.meta.url));
const GEN = readFileSync(join(here, 'fixtures/wasm/module-bytes.cjs'), 'utf8');
const BIG = '{ functions: 4000, adds: 1000 }';
const BIG_ERROR =
  '[CompileError: WebAssembly.compile(): Compiling function #3999 failed: Invalid opcode 0xff @+12028040]';
const TINY = '{ functions: 1, adds: 1 }';
const THROW = "console.log('ok'); throw new Error('boom');";
const BOOM = 'Error: boom';
/** Keeps the rejected promise reachable (still unhandled): no GC takes its report (#589). */
const held = (promise: string): string => `globalThis.held = ${promise};`;

interface Row {
  readonly id: string;
  readonly code: string;
  /** A run that ends in a report: the line Node's stderr carries (`fatalText` compares it all). */
  readonly report?: string;
}
const ROWS: readonly Row[] = [
  {
    id: 'compile(bytes).then',
    code: `WebAssembly.compile(moduleBytes(${BIG})).then(
      (m) => console.log('compile', m instanceof WebAssembly.Module, WebAssembly.Module.exports(m)[0].name),
      (e) => console.log('rejected', e.name));`,
  },
  {
    id: 'await compile(bytes) in an async function',
    code: `(async () => {
      const m = await WebAssembly.compile(moduleBytes(${BIG}));
      console.log('await compile', m instanceof WebAssembly.Module);
    })();`,
  },
  {
    id: 'instantiate(bytes, imports) fulfils',
    code: `WebAssembly.instantiate(moduleBytes({ ...${BIG}, imports: true }), { env: { f() {} } }).then(
      ({ module, instance }) => console.log('instantiate', module instanceof WebAssembly.Module, instance.exports.last()));`,
  },
  {
    id: 'instantiate(bytes, {}) rejects: imports missing',
    code: `WebAssembly.instantiate(moduleBytes({ ...${BIG}, imports: true }), {}).then(
      () => console.log('fulfilled'),
      (e) => console.log('rejected', e.name, e.message));`,
  },
  {
    id: "a failing compile nobody subscribed to: Node's CompileError report",
    code: held(`WebAssembly.compile(moduleBytes({ ...${BIG}, invalidLast: true }))`),
    report: BIG_ERROR,
  },
  {
    id: 'compile-chain: 1000 sequential compiles of a one-function module',
    code: `const tiny = moduleBytes({ functions: 1, adds: 1 });
    let n = 0;
    const step = () => WebAssembly.compile(tiny).then(() => (++n < 1000 ? step() : console.log('chain', n)));
    step();`,
  },
  // Guest code inside the call (ADR-0529 2026-11-29): V8 copies the bytes, then reads
  // `options.builtins`, a guest getter that can detach or shrink them while the job is running.
  {
    id: 'compile(bytes, options) whose builtins getter detaches the bytes',
    code: `const b = moduleBytes(${BIG});
    WebAssembly.compile(b, { get builtins() { b.buffer.transfer(); return []; } })
      .then((m) => console.log('compiled', m instanceof WebAssembly.Module));`,
  },
  {
    id: 'instantiate(bytes, imports, options) whose builtins getter detaches the bytes',
    code: `const b = moduleBytes(${BIG});
    WebAssembly.instantiate(b, {}, { get builtins() { b.buffer.transfer(); return []; } })
      .then(({ instance }) => console.log('instantiated', typeof instance.exports.last));`,
  },
  {
    id: 'compile(resizable ArrayBuffer) whose builtins getter resizes it to 0',
    code: `const src = moduleBytes(${BIG});
    const rb = new ArrayBuffer(src.length, { maxByteLength: src.length });
    new Uint8Array(rb).set(src);
    WebAssembly.compile(rb, { get builtins() { rb.resize(0); return []; } })
      .then((m) => console.log('compiled', m instanceof WebAssembly.Module));`,
  },
  {
    id: 'a failing compile nobody subscribed to, its builtins getter detaching the bytes: Node’s report',
    code: `const b = moduleBytes({ ...${BIG}, invalidLast: true });
    ${held('WebAssembly.compile(b, { get builtins() { b.buffer.transfer(); return []; } })')}`,
    report: BIG_ERROR,
  },
  {
    // The hold's decision reads the call's arguments: a missing one is `undefined` to V8, never
    // an `Array.prototype` index a guest defined.
    id: 'instantiate(bytes) with a guest Array.prototype[1] getter',
    code: `Object.defineProperty(Array.prototype, 1, { configurable: true, get() { return 5; }, set(v) { Object.defineProperty(this, 1, { value: v, writable: true, enumerable: true, configurable: true }); } });
    const p = WebAssembly.instantiate(moduleBytes(${BIG}));
    delete Array.prototype[1];
    p.then(({ instance }) => console.log('instantiated', typeof instance.exports.last));`,
  },
  // rifty's keepalive state is reached from the realm captured at load, not the guest's
  // `globalThis` binding, which guest code can rebind around a call (ADR-0529 2026-11-29).
  {
    id: 'compile(bytes) with globalThis rebound around the call',
    code: `const b = moduleBytes(${BIG});
    const real = globalThis;
    real.globalThis = { setTimeout };
    const p = WebAssembly.compile(b);
    real.globalThis = real;
    p.then((m) => console.log('compiled', m instanceof WebAssembly.Module));`,
  },
  {
    id: 'setTimeout with globalThis rebound around the call',
    code: `const real = globalThis;
    real.globalThis = { setTimeout };
    setTimeout(() => console.log('timer'), 20);
    real.globalThis = real;`,
  },
  // Equal to Node before the hold too: V8 settles the Module overload inside the call (not held);
  // the 6-byte and one-function compiles settled inside the drain's idle window (now held).
  {
    id: 'instantiate(Module, {}) rejects: imports missing',
    code: `WebAssembly.instantiate(new WebAssembly.Module(moduleBytes({ ...${BIG}, imports: true })), {}).then(
      () => console.log('fulfilled'),
      (e) => console.log('rejected', e.name, e.message));`,
  },
  {
    id: 'a failing compile of 6 bytes nobody subscribed to: its CompileError report',
    code: held('WebAssembly.compile(Uint8Array.of(0, 1, 2, 3, 4, 5))'),
    report:
      '[CompileError: WebAssembly.compile(): expected magic word 00 61 73 6d, found 00 01 02 03 @+0]',
  },
  {
    id: 'one compile of a one-function module',
    code: `WebAssembly.compile(moduleBytes({ functions: 1, adds: 1 })).then(() => console.log('tiny'));`,
  },
  ...[
    ['compile', 'one-function', TINY],
    ['compile', '12 MB', BIG],
    ['instantiate', '12 MB', BIG],
  ].map(
    ([call, size, spec]): Row => ({
      id: `await ${call}(${size} module); throw: Node's report`,
      code: held(`(async () => { await WebAssembly.${call}(moduleBytes(${spec})); ${THROW} })()`),
      report: BOOM,
    }),
  ),
  // An error thrown or a rejection made in a continuation, in the turn the call settles: reported,
  // or its `unhandledRejection` listener runs (PR #486's status loop; lost 1320 of 1320 before).
  ...['compile', 'instantiate'].flatMap((call) =>
    [
      ['one-function', TINY],
      ['12 MB', BIG],
    ].flatMap(([size, spec]): Row[] => [
      {
        id: `${call}(${size} module).then(throw)`,
        code: held(`WebAssembly.${call}(moduleBytes(${spec})).then(() => { ${THROW} })`),
        report: BOOM,
      },
      {
        id: `${call}(${size} module).then(throw) with an unhandledRejection listener`,
        code: `process.on('unhandledRejection', (e) => { console.log('UR ' + e.message); process.exit(7); }); ${held(`WebAssembly.${call}(moduleBytes(${spec})).then(() => { ${THROW} })`)}`,
      },
    ]),
  ),
  {
    id: 'instantiate(bytes).then((o) => use(o)) with a TypeError',
    code: held(
      `WebAssembly.instantiate(moduleBytes(${TINY})).then((o) => o.instance.exports.nope())`,
    ),
    report: 'TypeError: o.instance.exports.nope is not a function',
  },
  ...[
    ['.then().then(throw)', `.then(() => {}).then(() => { ${THROW} })`],
    ['.then(async throw)', `.then(async () => { ${THROW} })`],
    ['.finally(throw)', `.finally(() => { ${THROW} })`],
  ].map(
    ([id, tail]): Row => ({
      id: `compile(bytes)${id}`,
      code: held(`WebAssembly.compile(moduleBytes(${TINY}))${tail}`),
      report: BOOM,
    }),
  ),
  {
    // The rejected promise is the inner one: holding the chain would not hold it.
    id: 'compile(bytes).then(() => { Promise.reject() })',
    code: `WebAssembly.compile(moduleBytes(${TINY})).then(() => { console.log('ok'); ${held("Promise.reject(new Error('boom'))")} });`,
    report: BOOM,
  },
  {
    id: 'compile(bytes).then(throw) with a 50 ms timer pending',
    code: `setTimeout(() => {}, 50); ${held(`WebAssembly.compile(moduleBytes(${TINY})).then(() => { ${THROW} })`)}`,
    report: BOOM,
  },
  // The order, not only the output: a hold must not move a settle V8 makes inside the call.
  { id: 'settle order of each compile/instantiate shape', code: wasmSettleOrderSource },
];

interface Outcome {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
}
const source = (code: string): string => `${GEN}\n${code}\n`;
const projected = (oracle: Outcome): Outcome =>
  nodeFileExpected({ ...oracle, root: '\0' }, 'v24.0.0');
const FILE = 'async-wasm.cjs';

/** `node <FILE>` over `code` in a fresh dir, empty env: the oracle of a sandbox `exec`. */
function nodeFile(code: string): Outcome {
  const dir = mkdtempSync(join(tmpdir(), 'async-wasm-'));
  try {
    writeFileSync(join(dir, FILE), source(code));
    const r = spawnSync(process.execPath, [FILE], { cwd: dir, env: {}, encoding: 'utf8' });
    const stderr = r.stderr.replaceAll(dir, '/workspace');
    return projected({ stdout: r.stdout, stderr, exitCode: r.status });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A report without what this host declares: V8's location header, the frames, the trailer. */
function fatalText(stderr: string): string {
  return stderr
    .replace(/^(?:\n?[^\n]*:\d+\n[^\n]*\n *\^+\n)?\n*/, '')
    .split('\n')
    .filter((line) => !/^\s+at /.test(line) && !/^Node\.js v/.test(line))
    .join('\n')
    .trim();
}
/** Strict: Node's outcome on every run (one unexplained loss on record: `exit-differential-cells.ts`). */
async function expectRow(row: Row, oracle: Outcome, guest: () => Promise<Outcome>): Promise<void> {
  const seen = await guest();
  if (row.report === undefined) {
    expect(seen).toEqual(oracle);
    return;
  }
  const node = { ...oracle, stderr: fatalText(oracle.stderr) };
  expect(node).toMatchObject({ exitCode: 1 });
  expect(node.stderr.split('\n')).toContain(row.report);
  expect({ ...seen, stderr: fatalText(seen.stderr) }).toEqual(node);
}

beforeAll(() => {
  if (process.version !== 'v24.16.0')
    throw new Error(`oracle is Node v24.16.0, this is ${process.version}`);
});

describe('async WebAssembly with nothing else pending equals Node v24.16.0', () => {
  for (const row of ROWS) {
    it(`${row.id} — sandbox exec`, { timeout: 120_000 }, async () => {
      const sb = await createSandbox({ maxFsBytes: 16 << 20 });
      try {
        await sb.writeFile(FILE, source(row.code));
        await expectRow(row, nodeFile(row.code), async () => {
          const r = await sb.exec(FILE, { timeoutMs: 60_000 });
          return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode };
        });
      } finally {
        await sb.destroy();
      }
    });

    it(`${row.id} — runCode`, { timeout: 120_000 }, async () => {
      const raw = nodeEval(source(row.code));
      const node = projected({ stdout: raw.stdout, stderr: raw.stderr, exitCode: raw.code });
      await expectRow(row, node, async () => {
        const r = await runCode(source(row.code), { timeoutMs: 60_000 });
        return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode };
      });
    });
  }
});

/**
 * `compileStreaming`/`instantiateStreaming` (compat ❌): Node's shape, a named rejection. They
 * take a `Response`, and `fetch`/`Response` are this host's ceilings. The held `compile`/
 * `instantiate` keep Node's `Function#toString`.
 */
const STREAMING = `console.log(String(WebAssembly.compile), String(WebAssembly.instantiate), Object.keys(WebAssembly).join());
for (const n of ['compileStreaming', 'instantiateStreaming']) {
  const f = WebAssembly[n];
  const d = Object.getOwnPropertyDescriptor(WebAssembly, n) ?? {};
  console.log(n, typeof f, f?.name, f?.length, d.writable, d.enumerable, d.configurable, 'prototype' in Object(f));
  Promise.resolve().then(() => f(new Uint8Array(8))).then(() => console.log(n, 'fulfilled'), (e) => console.log(n, 'rejected', e.name, e.message));
}`;
const GAP = '(not available in the rifty isolate host, ADR-0557)';
const STREAMING_DECLARED = [
  `compileStreaming rejected NotImplementedError Not implemented: isolate-host.WebAssembly.compileStreaming ${GAP}`,
  `instantiateStreaming rejected NotImplementedError Not implemented: isolate-host.WebAssembly.instantiateStreaming ${GAP}`,
];

describe('WebAssembly streaming entry points: Node shape, named gap', () => {
  let node: string[];
  beforeAll(() => {
    const raw = nodeEval(STREAMING);
    expect(raw.code).toBe(0);
    node = raw.stdout.trimEnd().split('\n');
    // Node rejects bytes: not a Response.
    expect(node.slice(3)).toEqual(
      ['compileStreaming', 'instantiateStreaming'].map(
        (n) =>
          `${n} rejected TypeError The "source" argument must be an instance of Response or an Promise resolving to Response. Received an instance of Uint8Array`,
      ),
    );
  });
  const expected = () => ({
    exitCode: 0,
    stderr: '',
    lines: [...node.slice(0, 3), ...STREAMING_DECLARED],
  });

  it('sandbox exec', async () => {
    const sb = await createSandbox();
    try {
      await sb.writeFile(FILE, STREAMING);
      const r = await sb.exec(FILE);
      expect({
        exitCode: r.exitCode,
        stderr: r.stderr,
        lines: r.stdout.trimEnd().split('\n'),
      }).toEqual(expected());
    } finally {
      await sb.destroy();
    }
  });

  it('runCode', async () => {
    const r = await runCode(STREAMING);
    expect({
      exitCode: r.exitCode,
      stderr: r.stderr,
      lines: r.stdout.trimEnd().split('\n'),
    }).toEqual(expected());
  });
});

/**
 * The guest wires ADR-0529's hold to its own `WebAssembly` (rifty accounting, not a Node
 * oracle): the runtime's ref count, read by guest code right before and after each call, grows
 * by one per call that starts a compile job and not at all for one V8 settles inside the call.
 * Release and drain order: `runtime-js` `host-async-keepalive.test.ts`.
 */
const ACCOUNTING = `const STATE = Symbol.for('rifty.runtime-js.event-loop-keepalive.v1');
const refs = () => globalThis[STATE]?.refCount ?? 0;
const tiny = moduleBytes({ functions: 1, adds: 1 });
const delta = (call) => { const before = refs(); call().catch(() => {}); return refs() - before; };
console.log('held', [
  () => WebAssembly.compile(tiny),
  () => WebAssembly.instantiate(tiny, {}),
  () => WebAssembly.instantiate(new WebAssembly.Module(tiny)),
  () => WebAssembly.compile(5),
].map(delta).join(' '));
// No guest code in the hold (ADR-0529 2026-11-29): a held call reads no \`Promise[Symbol.species]\`
// and returns a real Promise whatever the species.
const species = Object.getOwnPropertyDescriptor(Promise, Symbol.species);
let reads = 0;
function NotAPromise(executor) { executor(() => {}, () => {}); }
Object.defineProperty(Promise, Symbol.species, { configurable: true, get() { reads += 1; return NotAPromise; } });
const before = refs();
const held = WebAssembly.compile(tiny);
const seen = [reads, refs() - before, held instanceof Promise, Object.getPrototypeOf(held) === Promise.prototype];
Object.defineProperty(Promise, Symbol.species, species);
console.log('species', seen.join(' '));`;

describe('the guest holds its own WebAssembly calls (ADR-0529 accounting)', () => {
  it('sandbox exec', async () => {
    const sb = await createSandbox();
    try {
      await sb.writeFile(FILE, source(ACCOUNTING));
      const r = await sb.exec(FILE);
      expect({ stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode }).toEqual({
        stdout: 'held 1 1 0 0\nspecies 0 1 true true\n',
        stderr: '',
        exitCode: 0,
      });
    } finally {
      await sb.destroy();
    }
  });

  it('runCode', async () => {
    const r = await runCode(source(ACCOUNTING));
    expect({ stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode }).toEqual({
      stdout: 'held 1 1 0 0\nspecies 0 1 true true\n',
      stderr: '',
      exitCode: 0,
    });
  });
});

/**
 * The hold is a post-guest path: with every prototype method, well-known symbol, inherited index
 * and `Reflect`/`Object` static it could reach replaced by a counting wrapper around the call
 * (`wasmPoisonContractSource`), the guest touches what Node touches (V8's own `then` lookup on
 * an `instantiate(Module)` result) and settles as Node; the ref delta is 1 per held shape, 0 else.
 * A future prototype walk in the decision or `hold` goes red here.
 */
const HELD = new Set([
  'compile(bytes)',
  'compile(ArrayBuffer)',
  'compile(bytes, options)',
  'instantiate(bytes)',
  'instantiate(bytes, {})',
  'instantiate(resizable)',
]);
function poisonView(stdout: string): { node: string[]; refs: string[] } {
  const lines = stdout.trimEnd().split('\n');
  return {
    node: lines.filter((l) => l.startsWith('HA|')),
    refs: lines.filter((l) => l.startsWith('REFS|')),
  };
}
const expectedRefs = (oracle: string[]): string[] =>
  oracle
    .filter((l) => l.startsWith('HA|poison:'))
    .map((l) => l.slice('HA|poison:'.length, l.indexOf('=')))
    .map((name) => `REFS|${name}=${HELD.has(name) ? 1 : 0}`);

describe('the hold runs no guest code: poisoned prototypes around each call (ADR-0529)', () => {
  it('sandbox exec', async () => {
    const oracle = nodeFile(wasmPoisonContractSource);
    const sb = await createSandbox();
    try {
      await sb.writeFile(FILE, source(wasmPoisonContractSource));
      const r = await sb.exec(FILE);
      const want = poisonView(oracle.stdout).node;
      expect({ exitCode: r.exitCode, stderr: r.stderr, ...poisonView(r.stdout) }).toEqual({
        exitCode: oracle.exitCode,
        stderr: oracle.stderr,
        node: want,
        refs: expectedRefs(want),
      });
    } finally {
      await sb.destroy();
    }
  });

  it('runCode', async () => {
    const raw = nodeEval(source(wasmPoisonContractSource));
    const r = await runCode(source(wasmPoisonContractSource));
    const want = poisonView(raw.stdout).node;
    expect({ exitCode: r.exitCode, stderr: r.stderr, ...poisonView(r.stdout) }).toEqual({
      exitCode: raw.code,
      stderr: raw.stderr,
      node: want,
      refs: expectedRefs(want),
    });
  });
});

/**
 * Declared (compat ⚠️, `backlog/runtime-js/host-async-hold-thenable-result`): the hold releases its
 * ref when V8's promise settles, and V8 resolves it with the result object, looking up its
 * `then`. A guest `then` on `WebAssembly.Module.prototype` or `Object.prototype` that never calls
 * back keeps the promise pending: Node exits with it pending, the guest is held to its deadline.
 * And the held copy resolves with the result again: a guest `then` is looked up twice (Node once).
 * `main`, which holds nothing, gives Node's output in every row: each is a regression of the hold.
 */
const THENABLE: readonly {
  readonly id: string;
  readonly code: string;
  readonly node: { readonly stdout: string; readonly exitCode: number };
  readonly guest: {
    readonly stdout: string;
    readonly termination?: string;
    readonly exitCode: number | null;
  };
}[] = [
  {
    id: 'a Module.prototype.then that never calls back',
    code: `WebAssembly.Module.prototype.then = function () { console.log('then called'); };
    WebAssembly.compile(moduleBytes({ functions: 1, adds: 1 })).then(() => console.log('settled'));
    console.log('end of script');`,
    node: { stdout: 'end of script\nthen called\n', exitCode: 0 },
    guest: { stdout: 'end of script\nthen called\n', termination: 'timeout', exitCode: null },
  },
  {
    id: 'an Object.prototype.then that never calls back, instantiate(bytes)',
    code: `Object.defineProperty(Object.prototype, 'then', { configurable: true, value: function () { console.log('then called'); delete Object.prototype.then; } });
    WebAssembly.instantiate(moduleBytes({ functions: 1, adds: 1 })).then(() => console.log('settled'));
    console.log('end of script');`,
    node: { stdout: 'end of script\nthen called\n', exitCode: 0 },
    guest: { stdout: 'end of script\nthen called\n', termination: 'timeout', exitCode: null },
  },
  {
    id: "the result's then looked up twice",
    code: `let gets = 0;
    Object.defineProperty(WebAssembly.Module.prototype, 'then', { configurable: true, get() { console.log('get', ++gets); return undefined; } });
    WebAssembly.compile(moduleBytes({ functions: 1, adds: 1 })).then(() => console.log('settled'));`,
    node: { stdout: 'get 1\nsettled\n', exitCode: 0 },
    guest: { stdout: 'get 1\nget 2\nsettled\n', exitCode: 0 },
  },
  // A regression against `main` (Node's output there): the second lookup decides the copy.
  ...[
    ['callable and silent: the continuation is lost, exit 0', '() => {}', ''],
    ['callable and rejecting: rejected', "(_f, r) => r(new Error('second'))", 'rejected second\n'],
    ['throws: rejected', "(() => { throw new Error('second'); })()", 'rejected second\n'],
  ].map(([what, second, stdout]) => ({
    id: `the result's then is not callable at the first lookup, at the second ${what}`,
    code: `let gets = 0;
    Object.defineProperty(WebAssembly.Module.prototype, 'then', { configurable: true, get() { gets += 1; return gets === 1 ? undefined : ${second}; } });
    WebAssembly.compile(moduleBytes({ functions: 1, adds: 1 })).then(() => console.log('continued'), (e) => console.log('rejected ' + e.message));`,
    node: { stdout: 'continued\n', exitCode: 0 },
    guest: { stdout: stdout as string, exitCode: 0 },
  })),
  {
    id: "the result's then resolves from an unref()'d timer: the hold runs what Node exits before",
    code: `WebAssembly.Module.prototype.then = function (resolve) { delete WebAssembly.Module.prototype.then; setTimeout(() => resolve(42), 10).unref(); };
    WebAssembly.compile(moduleBytes({ functions: 1, adds: 1 })).then((v) => console.log('settled', v));
    console.log('end');`,
    node: { stdout: 'end\n', exitCode: 0 },
    guest: { stdout: 'end\nsettled 42\n', exitCode: 0 },
  },
];

describe('declared: a guest then on the result object (ADR-0529 hold)', () => {
  for (const row of THENABLE) {
    it(`${row.id} — sandbox exec`, { timeout: 60_000 }, async () => {
      expect(nodeFile(row.code)).toMatchObject({ ...row.node, stderr: '' });
      const sb = await createSandbox();
      try {
        await sb.writeFile(FILE, source(row.code));
        const r = await sb.exec(FILE, { timeoutMs: 3000 });
        expect({
          stdout: r.stdout,
          stderr: r.stderr,
          termination: r.termination,
          exitCode: r.exitCode,
        }).toEqual({
          stderr: '',
          termination: undefined,
          ...row.guest,
        });
      } finally {
        await sb.destroy();
      }
    });

    it(`${row.id} — runCode`, { timeout: 60_000 }, async () => {
      const raw = nodeEval(source(row.code));
      expect({ stdout: raw.stdout, exitCode: raw.code, stderr: raw.stderr }).toEqual({
        ...row.node,
        stderr: '',
      });
      const r = await runCode(source(row.code), { timeoutMs: 3000 });
      expect({
        stdout: r.stdout,
        stderr: r.stderr,
        termination: r.termination,
        exitCode: r.exitCode,
      }).toEqual({
        stderr: '',
        termination: undefined,
        ...row.guest,
      });
    });
  }
});
