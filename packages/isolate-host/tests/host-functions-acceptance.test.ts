/**
 * Acceptance carrier of ADR-0591 (goal `epics/isolate-host-guest-calls-host-functions`, I1–I9, scenario
 * steps 1–8): a consumer's own functions given to a run (`hostFunctions` of `exec` and `runCode`),
 * called by guest code through `require('rifty:host')`. Parity rows run the same program in live
 * Node v24.16.0 with the host module served by an in-process stand-in answering the same values
 * over an outstanding I/O request (`fixtures/host-functions/standin.cjs`): the consumer's service is
 * the external boundary, the only thing stood in. Each Node answer pinned here was the same in 20
 * quiet runs and 20 beside a busy loop (`scripts/host-functions-node-stability.mjs`). Fault rows: every ending of a run with a
 * call in flight (the function's signal aborted, its late result dropped), the not-repeated rule.
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type Sandbox,
  createSandbox,
  poolReruns,
  registerTemplate,
  runCode,
} from '../src/index.ts';
import { ORDER, VALUES } from './host-functions-programs.ts';
import { ooxmlParts } from './ooxml-parts.ts';
import { childRun, nodeRun } from './support.ts';
import { closeRegistry, libraryArtifact, tempDir } from './template-artifact.ts';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, 'fixtures/host-functions');
const STANDIN = join(FIXTURES, 'standin.cjs');
type HostFunction = (value: unknown, context: { readonly signal: AbortSignal }) => unknown;
type Service = Record<string, HostFunction>;
const service = createRequire(import.meta.url)(join(FIXTURES, 'service.cjs')) as Service;
const MiB = 2 ** 20;
/** The documented limits (README §Host functions). */
const MAX_VALUE_BYTES = 32 * MiB;
const MAX_DEPTH = 64;
const MAX_IN_FLIGHT = 64;

afterAll(closeRegistry);
const work = mkdtempSync(join(tmpdir(), 'isolate-host-functions-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Every call of a service's functions, in order, with what each got. */
function recorded(functions: Service) {
  const calls: { name: string; value: unknown; signal: AbortSignal }[] = [];
  const wrapped: Service = {};
  for (const [name, fn] of Object.entries(functions))
    wrapped[name] = (value, context) => {
      calls.push({ name, value, signal: context.signal });
      return fn(value, context);
    };
  return { functions: wrapped, calls };
}

/** A preload installing the stand-in over the service module `servicePath` (live Node's side). */
function preload(dir: string, servicePath = join(FIXTURES, 'service.cjs')): string {
  const file = join(dir, 'host-preload.cjs');
  writeFileSync(
    file,
    `require(${JSON.stringify(STANDIN)}).install(require(${JSON.stringify(servicePath)}));\n`,
  );
  return file;
}

/** `node -r <stand-in> main.js [args]` in `dir`, empty env. */
async function nodeFile(dir: string, source: string, args: string[] = []) {
  writeFileSync(join(dir, 'main.js'), source);
  const r = await nodeRun(['-r', preload(dir), 'main.js', ...args], {
    cwd: dir,
    env: {},
    stdin: 'ignore',
  });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status };
}

/** `node -r <stand-in> -e code`, fresh dir, empty env. */
async function nodeEvalHost(code: string) {
  const dir = mkdtempSync(join(work, 'eval-'));
  const r = await nodeRun(['-r', preload(dir), '-e', code], { cwd: dir, env: {}, stdin: 'ignore' });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status };
}

/** `exec('main.js')` of `source` in a fresh sandbox with `hostFunctions`. */
async function execHost(
  source: string,
  hostFunctions: Service,
  extra: Record<string, unknown> = {},
) {
  const sb = await createSandbox();
  try {
    await sb.writeFile('/workspace/main.js', source);
    const r = await sb.exec('main.js', { hostFunctions, ...extra } as never);
    return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode };
  } finally {
    await sb.destroy();
  }
}

const settle = <T>(p: Promise<T>): Promise<{ value?: T; error?: Error & { code?: string } }> =>
  p.then(
    (value) => ({ value }),
    (error: Error & { code?: string }) => ({ error }),
  );

/** Pool workers of this test process (the guest's worker for a run with functions: its only one busy). */
function workers(): number[] {
  const out = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' });
  const pids: number[] = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m && Number(m[2]) === process.pid && (m[3] ?? '').includes('child.js'))
      pids.push(Number(m[1]));
  }
  return pids;
}
/** This process's child processes, reaped or not: a killed worker the pool has not seen exit counts. */
function children(): number {
  const out = execFileSync('ps', ['-A', '-o', 'ppid='], { encoding: 'utf8' });
  // `ps` itself is one.
  return out.split('\n').filter((l) => Number(l.trim()) === process.pid).length - 1;
}
const killWorkers = (): void => {
  for (const pid of workers()) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Never settles: a function the run's end must stop. */
const pending = (): Promise<never> => new Promise(() => {});

// ── Scenario 1–3: the service's deck over a template holding pptxgenjs 4.0.1 ─────────────────
describe('scenario: the service gives two functions to a run over a pptxgenjs template', () => {
  let identity: Promise<{ id: string; version: string }> | undefined;
  const template = () => {
    identity ??= libraryArtifact().then((a) => registerTemplate(a.archive));
    return identity;
  };
  let root: string | undefined;
  /** Live Node's tree: the artifact's `payload/node_modules` (`tar -x`), the program in `workspace`. */
  const nodeRoot = async (): Promise<string> => {
    if (root !== undefined) return root;
    const a = await libraryArtifact();
    const dir = tempDir('host-functions-oracle-');
    const tar = a.encoding === 'gzip' ? gunzipSync(a.archive) : a.archive;
    const out = await childRun('tar', ['-xf', '-', '-C', dir], { input: tar });
    if (out.status !== 0) throw new Error(`tar -x: ${out.stderr}`);
    root = realpathSync(tempDir('host-functions-root-'));
    cpSync(join(dir, 'payload/node_modules'), join(root, 'node_modules'), { recursive: true });
    mkdirSync(join(root, 'workspace'));
    return root;
  };

  it(
    'step 2: the deck live Node writes from the same main.js and answers',
    { timeout: 600_000 },
    async () => {
      const main = readFileSync(join(FIXTURES, 'deck.cjs'), 'utf8');
      const dir = join(await nodeRoot(), 'workspace');
      const node = await nodeFile(dir, main, ['out.pptx']);
      expect(node, node.stderr).toMatchObject({
        exitCode: 0,
        stdout: 'wrote out.pptx\n',
        stderr: '',
      });
      const nodeDeck = readFileSync(join(dir, 'out.pptx'));

      const sb = await createSandbox({ template: await template() });
      try {
        await sb.writeFile('/workspace/main.js', main);
        const { functions, calls } = recorded(service);
        const r = await sb.exec('main.js', {
          args: ['out.pptx'],
          hostFunctions: functions,
        } as never);
        expect({ stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode }).toEqual({
          stdout: node.stdout,
          stderr: '',
          exitCode: 0,
        });
        expect(calls.map(({ name, value }) => [name, value])).toEqual([
          ['quarterSales', { quarter: 'Q1' }],
          ['quarterSales', { quarter: 'Q2' }],
          ['downloadImage', 'https://cdn.example/logo.png'],
        ]);
        const deck = await sb.readFile('/workspace/out.pptx');
        const [want, got] = await Promise.all([ooxmlParts(nodeDeck), ooxmlParts(deck)]);
        expect(Object.keys(want)).toContain('ppt/charts/chart1.xml');
        expect(Object.keys(want)).toContain('ppt/media/image-1-1.png');
        expect(got).toEqual(want);
      } finally {
        await sb.destroy();
      }
    },
  );

  it(
    "step 3: a refused URL rejects with the function's message and code, no host frame; uncaught it ends the run as Node",
    { timeout: 120_000 },
    async () => {
      const main = readFileSync(join(FIXTURES, 'denied.cjs'), 'utf8');
      const node = await nodeFile(mkdtempSync(join(work, 'denied-')), main);
      expect(node.exitCode).toBe(1);
      const caught = JSON.parse(node.stdout) as Record<string, unknown>;
      expect(caught).toEqual({
        name: 'Error',
        message: 'host not allowed',
        code: 'E_DENIED',
        keys: ['code'],
        error: true,
        proto: true,
        stack: 'Error: host not allowed',
      });
      const r = await execHost(main, service);
      expect({ stdout: r.stdout, exitCode: r.exitCode }).toEqual({
        stdout: node.stdout,
        exitCode: 1,
      });
      // Node's report, but the reason's own props: the declared ⚠️ of a rejection's report (compat
      // «Fatal report …»: isolated-vm's copy keeps class, message and stack).
      expect(r.stderr).toBe(declaredReport(node.stderr));
      expect(r.stderr).not.toMatch(/isolate-host|dist\/|\.ts:|child\.js/);
    },
  );
});

/**
 * Node's report of an uncaught rejection as the isolate host prints it, by its declared ⚠️ rows:
 * no header (compat process.md «Fatal error stderr bytes»), rifty's `process.version`, and the
 * reason's own props lost to isolated-vm's copy (compat isolate-host).
 */
function declaredReport(nodeStderr: string): string {
  return nodeStderr
    .replace(/^\n?[^\n]*:\d+\n[^\n]*\n *\^+\n\n?/, '')
    .replace(/ \{\s*code: 'E_DENIED'\s*\}/, '')
    .replace(/Node\.js v[\d.]+/, 'Node.js v24.0.0');
}

// ── I4: order around a call, against live Node ────────────────────────────────────────────────
describe("order around a call is Node's (I4)", () => {
  for (const [name, row] of Object.entries(ORDER)) {
    it(`runCode: ${name}`, async () => {
      const node = await nodeEvalHost(row.code);
      expect({ stdout: node.stdout, exitCode: node.exitCode }).toEqual({
        stdout: row.stdout,
        exitCode: row.exitCode,
      });
      const r = await runCode(row.code, { hostFunctions: service } as never);
      expect({ stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode }).toEqual({
        stdout: node.stdout,
        stderr: node.stderr,
        exitCode: node.exitCode,
      });
    });
    it(`exec: ${name}`, async () => {
      const node = await nodeFile(mkdtempSync(join(work, 'order-')), row.code);
      expect({ stdout: node.stdout, exitCode: node.exitCode }).toEqual({
        stdout: row.stdout,
        exitCode: row.exitCode,
      });
      expect(await execHost(row.code, service)).toEqual(node);
    });
  }
});

// ── I2: values ────────────────────────────────────────────────────────────────────────────────
describe('values cross both ways exactly (I2)', () => {
  it('the value set, guest → consumer → guest, against live Node', async () => {
    const node = await nodeEvalHost(VALUES);
    expect(node.exitCode, node.stderr).toBe(0);
    expect(node.stdout).not.toMatch(/DIFF/);
    const { functions, calls } = recorded(service);
    const r = await runCode(VALUES, { hostFunctions: functions } as never);
    expect({ stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode }).toEqual({
      stdout: node.stdout,
      stderr: '',
      exitCode: 0,
    });
    // The consumer's values: fresh, of its own realm, bytes a plain Uint8Array of their own range.
    const byName = calls.map((c) => c.value);
    for (const value of byName) {
      if (value instanceof Uint8Array) {
        expect(Object.getPrototypeOf(value)).toBe(Uint8Array.prototype);
        expect(value.byteOffset).toBe(0);
        expect(value.buffer.byteLength).toBe(value.byteLength);
      } else if (typeof value === 'object' && value !== null && !Array.isArray(value))
        expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    }
    const proto = byName.find(
      (v) => typeof v === 'object' && v !== null && Object.hasOwn(v, '__proto__'),
    ) as Record<string, unknown>;
    expect(Object.getOwnPropertyNames(proto)).toEqual(['__proto__', 'x']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  /** Guest values that cannot cross: a TypeError at the call, the function not called. */
  const REFUSED_FROM_GUEST: Readonly<Record<string, string>> = {
    function: '() => 1',
    symbol: "Symbol('s')",
    bigint: '10n',
    date: 'new Date(0)',
    map: 'new Map()',
    regexp: '/x/',
    error: "new Error('e')",
    'class instance': 'new (class A {})()',
    'null prototype': 'Object.create(null)',
    accessor: '({ get g() { globalThis.getterRan = true; return 1; } })',
    proxy:
      '(globalThis.p = new Proxy({}, { ownKeys() { globalThis.trapRan = true; return []; } }))',
    'array proxy': 'new Proxy([], {})',
    'revocable proxy': 'Proxy.revocable({}, {}).proxy',
    hole: '[, 1]',
    'non-enumerable': "Object.defineProperty({}, 'h', { value: 1 })",
    'symbol key': "({ [Symbol('s')]: 1 })",
    'array with a named property': 'Object.assign([1], { x: 1 })',
    'array subclass': 'new (class L extends Array {})()',
    Uint16Array: 'new Uint16Array(1)',
    ArrayBuffer: 'new ArrayBuffer(1)',
    DataView: 'new DataView(new ArrayBuffer(1))',
    cyclic: '(() => { const o = {}; o.o = o; return o; })()',
    AbortSignal: 'new AbortController().signal',
    'boxed number': 'Object(1)',
    'nested function': '{ a: [{ f() {} }] }',
    'two arguments': '1, 2',
  };
  for (const [name, expr] of Object.entries(REFUSED_FROM_GUEST)) {
    it(`from the guest: ${name} is a TypeError at the call, nothing called`, async () => {
      const { functions, calls } = recorded(service);
      const r = await runCode(
        `const host = require('rifty:host');
let sync = true, out;
try { host.echo(${expr}).then(() => console.log('crossed'), (e) => console.log('rejected', e.name)); out = 'returned'; }
catch (e) { out = [e.name, e.code, e instanceof TypeError, sync].join(' '); }
console.log(out, !!globalThis.getterRan, !!globalThis.trapRan);`,
        { hostFunctions: functions } as never,
      );
      expect(r.stdout).toBe('TypeError ERR_ISOLATE_HOST_FUNCTION_VALUE true true false false\n');
      expect(r.exitCode).toBe(0);
      expect(calls).toEqual([]);
    });
  }

  /** Consumer results that cannot cross: the guest's promise rejects TypeError. */
  const REFUSED_FROM_CONSUMER: Readonly<Record<string, () => unknown>> = {
    function: () => () => 1,
    symbol: () => Symbol('s'),
    bigint: () => 10n,
    date: () => new Date(0),
    map: () => new Map(),
    'class instance': () => new (class A {})(),
    'null prototype': () => Object.create(null),
    accessor: () => ({
      get g() {
        return 1;
      },
    }),
    proxy: () => new Proxy({}, {}),
    // biome-ignore lint/suspicious/noSparseArray: the hole is the case.
    hole: () => [, 1],
    'symbol key': () => ({ [Symbol('s')]: 1 }),
    Uint16Array: () => new Uint16Array(1),
    cyclic: () => {
      const o: Record<string, unknown> = {};
      o.o = o;
      return o;
    },
    AbortSignal: () => new AbortController().signal,
    'undefined inside an array is fine, a function inside is not': () => [undefined, () => 1],
  };
  for (const [name, make] of Object.entries(REFUSED_FROM_CONSUMER)) {
    it(`from the consumer: ${name} rejects the guest's promise with a TypeError`, async () => {
      const r = await runCode(
        `require('rifty:host').make().then((v) => console.log('crossed', typeof v), (e) => console.log(e.name, e.code, e instanceof TypeError, /\\.ts:|node:internal|dist\\//.test(e.stack)));`,
        { hostFunctions: { make: () => make() } } as never,
      );
      expect(r.stdout).toBe('TypeError ERR_ISOLATE_HOST_FUNCTION_VALUE true false\n');
    });
  }
});

// ── I1: names, the option ─────────────────────────────────────────────────────────────────────
describe('a run sees exactly the functions given to it (I1)', () => {
  it('the module: its own names only, frozen, no prototype; another name calls nothing', async () => {
    const { functions, calls } = recorded(service);
    const r = await runCode(
      `const host = require('rifty:host');
const tries = Object.create(null);
for (const name of ['nope', 'constructor', '__proto__', 'toString', 'hasOwnProperty']) {
  try { host[name]('x'); tries[name] = 'called'; } catch (e) { tries[name] = e.name; }
}
console.log(JSON.stringify(Object.keys(host)), Object.getPrototypeOf(host), Object.isFrozen(host), JSON.stringify(tries));
console.log(require('module').builtinModules.includes('rifty:host'), require('module').isBuiltin('rifty:host'));
const code = (s) => { try { require(s); } catch (e) { return e.code; } };
console.log(code('node:rifty:host') === code('node:nope'));`,
      { hostFunctions: functions } as never,
    );
    expect(r.stdout).toBe(
      `["quarterSales","downloadImage","echo"] null true {"nope":"TypeError","constructor":"TypeError","__proto__":"TypeError","toString":"TypeError","hasOwnProperty":"TypeError"}\nfalse false\ntrue\n`,
    );
    expect(calls).toEqual([]);
  });

  it('a file run reaches the module by every ES module form; given none, not found', async () => {
    const { functions, calls } = recorded({ echo: (v) => v });
    const sb = await createSandbox();
    try {
      const files: Record<string, string> = {
        'default.mjs': `import host from 'rifty:host'; console.log(await host.echo('default'));`,
        'named.mjs': `import { echo } from 'rifty:host'; console.log(await echo('named'));`,
        'ns.mjs': `import * as ns from 'rifty:host'; const d = await import('rifty:host'); console.log(Object.keys(ns).join(), ns.default === d.default, ns.echo === ns.default.echo, await d.echo('dynamic'));`,
        'missing.mjs': `import { nope } from 'rifty:host'; console.log(nope);`,
        'prefixed.mjs': `try { await import('node:rifty:host'); } catch (e) { console.log(e.code); }`,
      };
      for (const [name, source] of Object.entries(files))
        await sb.writeFile(`/workspace/${name}`, source);
      const out: string[] = [];
      for (const name of Object.keys(files)) {
        const r = await sb.exec(name, { hostFunctions: functions } as never);
        out.push(
          `${r.exitCode} ${r.stdout.trim()}${/SyntaxError: [^\n]*'nope'/.test(r.stderr) ? ' SyntaxError' : ''}`,
        );
      }
      const none = await sb.exec('default.mjs');
      out.push(`${none.exitCode} ${/MODULE_NOT_FOUND/.test(none.stderr)}`);
      expect(out).toEqual([
        '0 default',
        '0 named',
        '0 default,echo true true dynamic',
        '1  SyntaxError',
        '0 MODULE_NOT_FOUND',
        '1 true',
      ]);
      expect(calls.map((c) => c.value)).toEqual(['default', 'named', 'dynamic']);
    } finally {
      await sb.destroy();
    }
  });

  it('a run given no functions: the module is not there, as in Node', async () => {
    const r = await runCode(`try { require('rifty:host'); } catch (e) { console.log(e.code); }`);
    expect(r.stdout).toBe('MODULE_NOT_FOUND\n');
  });

  for (const [name, value] of [
    ['a string', 'x'],
    ['null', null],
    ['an array', [() => 1]],
    ['a function', () => 1],
    ['an object holding a non-function', { a: () => 1, b: 1 }],
  ] as const) {
    it(`an option that is not an object of functions (${name}) rejects before any guest code`, async () => {
      const sb = await createSandbox();
      try {
        await sb.writeFile('/workspace/main.js', "require('fs').writeFileSync('ran', '1')");
        const viaExec = await settle(sb.exec('main.js', { hostFunctions: value } as never));
        expect(viaExec.error?.code).toBe('ERR_INVALID_ARG_TYPE');
        expect((await sb.list()).map((e) => e.name)).toEqual(['main.js']);
      } finally {
        await sb.destroy();
      }
      const viaRunCode = await settle(
        runCode("console.log('ran')", { hostFunctions: value } as never),
      );
      expect(viaRunCode.error?.code).toBe('ERR_INVALID_ARG_TYPE');
    });
  }
});

// ── I7: limits each way, at exactly their documented values ───────────────────────────────────
describe('limits at exactly their documented values (I7)', () => {
  it(
    `a value of ${MAX_VALUE_BYTES} encoded bytes crosses each way; one more is a RangeError`,
    { timeout: 120_000 },
    async () => {
      const { functions, calls } = recorded({
        size: (n) => new Uint8Array((n as number) - 5),
        take: (v) => (v as Uint8Array).byteLength,
      });
      const r = await runCode(
        `const host = require('rifty:host'); const M = ${MAX_VALUE_BYTES};
const show = (p) => p.then((v) => 'ok ' + (typeof v === 'number' ? v : v.byteLength), (e) => [e.name, e.code].join(' '));
(async () => {
  console.log(await show(host.size(M)), await show(host.size(M + 1)));
  let sync;
  try { host.take(new Uint8Array(M - 4)); sync = 'returned'; } catch (e) { sync = [e.name, e.code].join(' '); }
  console.log(await show(host.take(new Uint8Array(M - 5))), sync);
})();`,
        { hostFunctions: functions, memoryLimitMb: 512, timeoutMs: 100_000 } as never,
      );
      expect(r.stdout).toBe(
        `ok ${MAX_VALUE_BYTES - 5} RangeError ERR_ISOLATE_HOST_FUNCTION_LIMIT\nok ${MAX_VALUE_BYTES - 5} RangeError ERR_ISOLATE_HOST_FUNCTION_LIMIT\n`,
      );
      expect(calls.map((c) => c.name)).toEqual(['size', 'size', 'take']);
    },
  );

  it(`nesting of ${MAX_DEPTH} arrays or objects crosses each way; one more is a RangeError`, async () => {
    const nest = (n: number): unknown => (n === 0 ? 0 : [nest(n - 1)]);
    const { functions, calls } = recorded({
      deep: (n) => nest(n as number),
      echo: (v) => v,
    });
    const r = await runCode(
      `const host = require('rifty:host');
const nest = (n) => (n === 0 ? 0 : n % 2 ? [nest(n - 1)] : { k: nest(n - 1) });
const show = (p) => p.then(() => 'ok', (e) => [e.name, e.code].join(' '));
(async () => {
  let sync;
  try { host.echo(nest(${MAX_DEPTH + 1})); sync = 'returned'; } catch (e) { sync = [e.name, e.code].join(' '); }
  console.log(await show(host.echo(nest(${MAX_DEPTH}))), sync, await show(host.deep(${MAX_DEPTH})), await show(host.deep(${MAX_DEPTH + 1})));
})();`,
      { hostFunctions: functions } as never,
    );
    expect(r.stdout).toBe(
      'ok RangeError ERR_ISOLATE_HOST_FUNCTION_LIMIT ok RangeError ERR_ISOLATE_HOST_FUNCTION_LIMIT\n',
    );
    expect(calls.map((c) => c.name)).toEqual(['echo', 'deep', 'deep']);
  });

  it(`${MAX_IN_FLIGHT} calls in flight per run; one more is a RangeError at the call, nothing called`, async () => {
    let release = (): void => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let started = 0;
    let allStarted = (): void => {};
    const sixtyFour = new Promise<void>((r) => {
      allStarted = r;
    });
    const r = runCode(
      `const host = require('rifty:host'); const all = [];
for (let i = 0; i < ${MAX_IN_FLIGHT}; i++) all.push(host.wait(i));
let extra; try { host.wait(-1); extra = 'returned'; } catch (e) { extra = [e.name, e.code].join(' '); }
console.log(extra);
Promise.all(all).then((v) => { console.log(v.length); return host.wait(0); }).then(() => console.log('after'));`,
      {
        hostFunctions: {
          wait: async (v: unknown) => {
            started++;
            if (started === MAX_IN_FLIGHT) allStarted();
            if (v === 0 && started > MAX_IN_FLIGHT) return v;
            await gate;
            return v;
          },
        },
      } as never,
    );
    // The 65th was refused in the guest's same turn, before any of the 64 frames left it.
    await sixtyFour;
    expect(started).toBe(MAX_IN_FLIGHT);
    release();
    const done = await r;
    expect(done.stdout).toBe(
      `RangeError ERR_ISOLATE_HOST_FUNCTION_LIMIT\n${MAX_IN_FLIGHT}\nafter\n`,
    );
    expect(started).toBe(MAX_IN_FLIGHT + 1);
  });

  it(
    `the arguments of a run's calls in flight total at most ${MAX_VALUE_BYTES} encoded bytes`,
    { timeout: 120_000 },
    async () => {
      const calls: number[] = [];
      let release = (): void => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      let bothHeld = (): void => {};
      const held = new Promise<void>((r) => {
        bothHeld = r;
      });
      const r = runCode(
        `const host = require('rifty:host'); const half = ${MAX_VALUE_BYTES / 2};
const a = host.hold(new Uint8Array(half - 5)), b = host.hold(new Uint8Array(half - 5));
let c; try { host.hold(undefined); c = 'returned'; } catch (e) { c = [e.name, e.code].join(' '); }
console.log(c);
Promise.all([a, b]).then(() => host.hold(undefined)).then(() => console.log('freed'));`,
        {
          memoryLimitMb: 512,
          hostFunctions: {
            hold: async (v: unknown) => {
              calls.push(v instanceof Uint8Array ? v.byteLength : -1);
              if (v === undefined) return;
              if (calls.length === 2) bothHeld();
              await gate;
            },
          },
        } as never,
      );
      await held;
      release();
      expect((await r).stdout).toBe('RangeError ERR_ISOLATE_HOST_FUNCTION_LIMIT\nfreed\n');
      expect(calls).toEqual([MAX_VALUE_BYTES / 2 - 5, MAX_VALUE_BYTES / 2 - 5, -1]);
    },
  );
});

// ── I3: host errors ───────────────────────────────────────────────────────────────────────────
describe('a host error reaches the guest as message and code only (I3)', () => {
  const THROWN: Readonly<Record<string, [() => unknown, string]>> = {
    'Error with a string code': [
      () => Object.assign(new Error('db down'), { code: 'E_DB' }),
      'Error|db down|E_DB|code',
    ],
    'TypeError with a number code': [
      () => Object.assign(new TypeError('bad'), { code: 7 }),
      'Error|bad|7|code',
    ],
    'a code of another type is left out': [
      () => Object.assign(new Error('m'), { code: { x: 1 } }),
      'Error|m||',
    ],
    'a code getter that throws is left out': [
      () =>
        Object.defineProperty(new Error('m'), 'code', {
          get() {
            throw new Error('no');
          },
        }),
      'Error|m||',
    ],
    'other own fields do not cross': [
      () =>
        Object.assign(new Error('m'), { path: '/srv/secret', errno: -2, cause: new Error('c') }),
      'Error|m||',
    ],
    'a string': [() => 'just text', 'Error|The host function "f" failed||'],
    'a plain object with a message': [
      () => ({ message: 'm', code: 'E' }),
      'Error|The host function "f" failed||',
    ],
    undefined: [() => undefined, 'Error|The host function "f" failed||'],
    'an Error whose message is not a string': [
      () => Object.assign(new Error(), { message: 5 }),
      'Error|The host function "f" failed||',
    ],
    'an Error whose message getter throws': [
      () =>
        Object.defineProperty(new Error('x'), 'message', {
          get() {
            throw new Error('no');
          },
        }),
      'Error|The host function "f" failed||',
    ],
    // `util.types.isNativeError` is false for a Proxy: not an Error by the rule (ADR-0591 §12).
    'a Proxy': [() => new Proxy(new Error('p'), {}), 'Error|The host function "f" failed||'],
  };
  for (const [name, [make, want]] of Object.entries(THROWN)) {
    for (const how of ['throw', 'reject'] as const) {
      it(`${how}: ${name}`, async () => {
        const r = await runCode(
          `require('rifty:host').f().catch((e) => console.log([e.name, e.message, e.code, Object.keys(e).join()].join('|'), e.stack === 'Error: ' + e.message, e instanceof Error));`,
          {
            hostFunctions: {
              f:
                how === 'throw'
                  ? () => {
                      throw make();
                    }
                  : () => Promise.reject(make()),
            },
          } as never,
        );
        expect(r.stdout).toBe(`${want} true true\n`);
      });
    }
  }
});

// ── I5: every ending of a run settles its calls in flight ─────────────────────────────────────
describe('every ending of a run settles the calls in flight (I5, scenario 5–6)', () => {
  /** A function that never settles, its signal recorded; and one answering after the run's end. */
  function stoppable() {
    const signals: AbortSignal[] = [];
    let unhandled = 0;
    const onUnhandled = () => {
      unhandled++;
    };
    process.on('unhandledRejection', onUnhandled);
    const functions: Service = {
      hang: (_v, { signal }) => {
        signals.push(signal);
        return pending();
      },
      // Settles (rejects) after the run's end: reaches nobody, no unhandled rejection here.
      late: (_v, { signal }) => {
        signals.push(signal);
        let rejected = (): void => {};
        lates.push(
          new Promise<void>((r) => {
            rejected = r;
          }),
        );
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () =>
            setTimeout(() => {
              reject(new Error('late'));
              rejected();
            }, 50),
          ),
        );
      },
    };
    const lates: Promise<void>[] = [];
    /** Once every late rejection is out and Node had its turn to report it unhandled. */
    const done = async () => {
      await Promise.all(lates);
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      process.off('unhandledRejection', onUnhandled);
      return unhandled;
    };
    return { functions, signals, done };
  }

  it('timeout with a call pending: termination timeout, the signal aborted, files of before', async () => {
    for (const entry of ['runCode', 'exec'] as const) {
      const s = stoppable();
      const code = `require('fs').writeFileSync('w', '1'); require('rifty:host').late(); require('rifty:host').hang(); console.log('called');`;
      let r: { termination?: string; stdout: string };
      let files: string[] = [];
      // The deadline covers a fresh worker's start and the restore before the calls: 500 ms was
      // passed before `called` under load 39.
      if (entry === 'runCode')
        r = await runCode(code, { hostFunctions: s.functions, timeoutMs: 3000 } as never);
      else {
        const sb = await createSandbox();
        try {
          await sb.writeFile('/workspace/main.js', code);
          r = await sb.exec('main.js', { hostFunctions: s.functions, timeoutMs: 3000 } as never);
          files = (await sb.list()).map((e) => e.name);
        } finally {
          await sb.destroy();
        }
      }
      expect(r.termination).toBe('timeout');
      expect(r.stdout).toBe('called\n');
      expect(s.signals.map((x) => x.aborted)).toEqual([true, true]);
      if (entry === 'exec') expect(files).toEqual(['main.js']);
      expect(await s.done()).toBe(0);
    }
  });

  it('abort and destroy with a call pending: AbortError / DESTROYED, the signal aborted, the sandbox as before', async () => {
    for (const how of ['abort', 'destroy'] as const) {
      const s = stoppable();
      const sb: Sandbox = await createSandbox();
      await sb.writeFile(
        '/workspace/main.js',
        `require('fs').writeFileSync('w', '1'); require('rifty:host').late();`,
      );
      const controller = new AbortController();
      const run = settle(
        sb.exec('main.js', { hostFunctions: s.functions, signal: controller.signal } as never),
      );
      for (let i = 0; i < 200 && s.signals.length === 0; i++) await sleep(10);
      expect(s.signals.length).toBe(1);
      if (how === 'abort') controller.abort();
      else void sb.destroy();
      const { error } = await run;
      if (how === 'abort') {
        expect(error?.name).toBe('AbortError');
        expect((await sb.list()).map((e) => e.name)).toEqual(['main.js']);
        await sb.destroy();
      } else expect(error?.code).toBe('ERR_ISOLATE_HOST_SANDBOX_DESTROYED');
      expect(s.signals[0]?.aborted).toBe(true);
      expect(await s.done()).toBe(0);
    }
  });

  it('abort and destroy in the turns right after exec: the run cancelled, nothing called', async () => {
    for (const how of ['abort', 'destroy'] as const)
      for (let turns = 0; turns <= 4; turns++) {
        const { functions, calls } = recorded({ f: () => 1 });
        const sb = await createSandbox();
        await sb.writeFile('/workspace/main.js', `require('rifty:host').f('hi');`);
        const controller = new AbortController();
        const run = settle(
          sb.exec('main.js', { hostFunctions: functions, signal: controller.signal } as never),
        );
        for (let i = 0; i < turns; i++) await null;
        const destroyed = how === 'abort' ? controller.abort() : sb.destroy();
        const { error } = await run;
        if (how === 'abort') {
          expect(error?.name).toBe('AbortError');
          // The next op waits for the aborted exec's run to end: one that went on has called.
          await sb.list();
          await sb.destroy();
        } else {
          expect(error?.code).toBe('ERR_ISOLATE_HOST_SANDBOX_DESTROYED');
          await destroyed;
        }
        expect({ how, turns, calls: calls.length }).toEqual({ how, turns, calls: 0 });
      }
  });

  it('memory after a call: termination memory, the signal aborted, nothing repeated', async () => {
    const s = stoppable();
    const r = await runCode(
      `require('rifty:host').hang(); const a = []; for (;;) a.push({ x: Math.random(), s: 'y'.repeat(100) });`,
      { hostFunctions: s.functions, memoryLimitMb: 64 } as never,
    );
    expect(r.termination).toBe('memory');
    expect(s.signals.map((x) => x.aborted)).toEqual([true]);
  });

  it('process.exit() and an uncaught error with a call pending: the signal aborted at the end', async () => {
    for (const end of ['process.exit(3)', "throw new Error('boom')"]) {
      const s = stoppable();
      const r = await runCode(`require('rifty:host').hang(); setTimeout(() => { ${end} }, 10);`, {
        hostFunctions: s.functions,
      } as never);
      expect(r.exitCode).toBe(end.startsWith('process') ? 3 : 1);
      expect(s.signals.map((x) => x.aborted)).toEqual([true]);
    }
  });

  it('a call in an exit listener after process.exit() or a fatal error starts nothing', async () => {
    for (const end of ['process.exit(0)', "throw new Error('boom')"]) {
      const { functions, calls } = recorded({ echo: (v) => v });
      const r = await runCode(
        `const host = require('rifty:host'); process.on('exit', () => { host.echo('in exit'); Promise.resolve().then(() => host.echo('queued')); }); setTimeout(() => { ${end} }, 0);`,
        { hostFunctions: functions } as never,
      );
      expect(r.exitCode).toBe(end.startsWith('process') ? 0 : 1);
      expect(calls).toEqual([]);
    }
  });

  it("a call in a natural end's exit listener starts its function, aborted at once after", async () => {
    const { functions, calls } = recorded({ hang: () => pending() });
    const r = await runCode(`process.on('exit', () => require('rifty:host').hang('x'));`, {
      hostFunctions: functions,
    } as never);
    expect(r.exitCode).toBe(0);
    expect(calls.map((c) => [c.value, c.signal.aborted])).toEqual([['x', true]]);
  });

  it("a call queued behind a natural end's last exit listener starts nothing", async () => {
    const { functions, calls } = recorded({ echo: (v) => v });
    // Node runs the microtask after the listener returns: its I/O starts and never completes.
    const r = await runCode(
      `const host = require('rifty:host'); process.on('exit', () => { Promise.resolve().then(() => host.echo('queued')); console.log('listener'); });`,
      { hostFunctions: functions } as never,
    );
    expect({ stdout: r.stdout, exitCode: r.exitCode }).toEqual({
      stdout: 'listener\n',
      exitCode: 0,
    });
    expect(calls).toEqual([]);
  });

  it('a function that never settles holds no slot or sandbox past its run', async () => {
    const sb = await createSandbox();
    await sb.writeFile('/workspace/main.js', `require('rifty:host').hang(); process.exit(0);`);
    const r = await sb.exec('main.js', { hostFunctions: { hang: () => pending() } } as never);
    expect(r.exitCode).toBe(0);
    await sb.writeFile('/workspace/next.txt', 'x');
    expect(await sb.readFile('/workspace/next.txt')).toEqual(new Uint8Array([120]));
    await sb.destroy();
  });
});

// ── I6: at most once ──────────────────────────────────────────────────────────────────────────
describe('no guest call reaches a function twice (I6, scenario 7)', () => {
  it('a worker lost after a call: not rerun, ERR_ISOLATE_HOST_FUNCTION_CALLED, files of before, the signal aborted', async () => {
    for (const entry of ['runCode', 'exec'] as const) {
      const reruns = poolReruns();
      const signals: AbortSignal[] = [];
      const functions: Service = {
        report: (_v, { signal }) => {
          signals.push(signal);
          killWorkers();
          return pending();
        },
      };
      const code = `require('fs').writeFileSync('w', '1'); require('rifty:host').report();`;
      let outcome: { error?: Error & { code?: string } };
      if (entry === 'runCode')
        outcome = await settle(runCode(code, { hostFunctions: functions } as never));
      else {
        const sb = await createSandbox();
        await sb.writeFile('/workspace/main.js', code);
        outcome = await settle(sb.exec('main.js', { hostFunctions: functions } as never));
        expect((await sb.list()).map((e) => e.name)).toEqual(['main.js']);
        await sb.destroy();
      }
      expect(outcome.error?.code).toBe('ERR_ISOLATE_HOST_FUNCTION_CALLED');
      expect(outcome.error?.message).toMatch(/exited unexpectedly/);
      expect(signals.map((s) => s.aborted)).toEqual([true]);
      expect(poolReruns()).toBe(reruns);
    }
  });

  it('a worker lost before any call: the run reruns once, as today, and the function runs once', async () => {
    const reruns = poolReruns();
    const { functions, calls } = recorded({ echo: (v) => v });
    const run = runCode(
      `setTimeout(() => require('rifty:host').echo('once').then(console.log), 1500);`,
      {
        hostFunctions: functions,
        timeoutMs: 20_000,
      } as never,
    );
    // Lost before its call (at 1500 ms): as soon as its worker is up.
    for (let i = 0; i < 500 && workers().length === 0; i++) await sleep(10);
    killWorkers();
    const r = await run;
    expect(r.stdout).toBe('once\n');
    expect(calls.map((c) => c.value)).toEqual(['once']);
    expect(poolReruns()).toBe(reruns + 1);
  });

  it('in a rerun: its worker lost after a call is not rerun again, said so', async () => {
    let first = true;
    const functions: Service = {
      report: () => {
        if (first) {
          first = false;
          killWorkers();
        }
        return pending();
      },
    };
    const run = settle(
      runCode(`setTimeout(() => require('rifty:host').report(), 1500);`, {
        hostFunctions: functions,
        timeoutMs: 20_000,
      } as never),
    );
    // Lost before its call (at 1500 ms): as soon as its worker is up.
    for (let i = 0; i < 500 && workers().length === 0; i++) await sleep(10);
    killWorkers();
    const { error } = await run;
    expect(error?.code).toBe('ERR_ISOLATE_HOST_FUNCTION_CALLED');
  });

  it('in a rerun: out of time after a call, said so', async () => {
    const signals: AbortSignal[] = [];
    const run = settle(
      runCode(`setTimeout(() => require('rifty:host').report(), 1500);`, {
        hostFunctions: {
          report: (_v: unknown, { signal }: { signal: AbortSignal }) => {
            signals.push(signal);
            return pending();
          },
        },
        timeoutMs: 6000,
      } as never),
    );
    // Lost before its call (at 1500 ms): its rerun calls, then runs out of the first deadline.
    for (let i = 0; i < 500 && workers().length === 0; i++) await sleep(10);
    killWorkers();
    const { error } = await run;
    expect(error?.code).toBe('ERR_ISOLATE_HOST_FUNCTION_CALLED');
    expect(error?.message).toMatch(/did not finish within timeoutMs; a host function was called/);
    expect(signals.map((s) => s.aborted)).toEqual([true]);
  });
});

// ── I8: placement keeps every guarantee ───────────────────────────────────────────────────────
describe('giving functions weakens no guarantee (I8)', () => {
  it(
    "a run's own exhaustion of its worker after a call is its memory",
    { timeout: 120_000 },
    async () => {
      const { functions, calls } = recorded({ echo: (v) => v });
      const r = await runCode(
        `require('rifty:host').echo(1).then(() => { const m = new WebAssembly.Memory({ initial: 1, maximum: 65536 }); let k = 0; const step = () => { if (k++ >= 400) return; m.grow(160); const u = new Uint8Array(m.buffer); for (let i = 0; i < u.length; i += 4096) u[i] = 1; setTimeout(step, 10) }; step(); });`,
        { hostFunctions: functions, memoryLimitMb: 64, timeoutMs: 60_000 } as never,
      );
      expect(r.termination).toBe('memory');
      expect(calls.length).toBe(1);
    },
  );

  it('runCode with functions: the deadline runs from the call, its loop blocked right after', async () => {
    const { functions, calls } = recorded({ f: () => 1 });
    const timeoutMs = 2000;
    const order: string[] = [];
    const ended = (name: string) => (r: { termination?: string }) => {
      order.push(`${name} ${r.termination}`);
    };
    const run = runCode('for (;;);', { hostFunctions: functions, timeoutMs } as never).then(
      ended('functions'),
    );
    // The consumer busy past the deadline right after the call, before the codec could load.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, timeoutMs * 1.5);
    // Called after the busy spell: a deadline counted from the first call is past due before
    // this one's; one counted from the codec's load is due after it.
    const plain = runCode('for (;;);', { timeoutMs }).then(ended('plain'));
    await Promise.all([run, plain]);
    expect(order).toEqual(['functions timeout', 'plain timeout']);
    expect(calls).toEqual([]);
  });

  it(
    'a neighbour that exhausts its worker changes a run with functions only by delay',
    { timeout: 120_000 },
    async () => {
      const { functions, calls } = recorded({ echo: (v) => v });
      // No worker of an earlier row: a run with functions packed as any other would join the
      // culprit's fresh worker, and the culprit's exhaustion would end it.
      killWorkers();
      for (let i = 0; i < 500 && children() > 0; i++) await sleep(10);
      expect(children()).toBe(0);
      const culprit = runCode(
        'const m = new WebAssembly.Memory({ initial: 1, maximum: 65536 }); let k = 0; const step = () => { if (k++ >= 400) return; m.grow(160); const u = new Uint8Array(m.buffer); for (let i = 0; i < u.length; i += 4096) u[i] = 1; setTimeout(step, 10) }; step()',
        { memoryLimitMb: 64, timeoutMs: 60_000 },
      );
      // ~5 s of calls: the culprit exhausts its worker (~1.5 s) while this run still calls.
      const run = runCode(
        `const host = require('rifty:host'); let n = 0; const tick = () => host.echo(n++).then(() => n < 100 ? setTimeout(tick, 50) : console.log('done', n)); tick();`,
        { hostFunctions: functions, timeoutMs: 60_000 } as never,
      );
      const [c, r] = await Promise.all([culprit, run]);
      expect(c.termination).toBe('memory');
      expect({ stdout: r.stdout, exitCode: r.exitCode }).toEqual({
        stdout: 'done 100\n',
        exitCode: 0,
      });
      expect(calls.length).toBe(100);
    },
  );
});
