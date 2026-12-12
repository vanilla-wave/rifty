import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { expect, test } from '@playwright/test';

// No-COI project commands run every `node` in one reused toolchain realm
// (ADR-0418 §5); Node starts each process in a fresh one.
//
// (a) Node v24.16.0 lib/internal/process/execution.js runScriptInContext (via
// evalScript) defines `[eval]`'s module, exports, __dirname, require (in the
// `[eval]-wrapper`) and __filename on globalThis. They die with that process:
// a later `node` sees none of them, and a guest value an earlier command left
// under one of those names is still there after the eval process ends. A
// `node` also never sees rifty's console `require` (runtime-js worker-entry.ts):
// a Node process has no global `require`. A binding the realm cannot return (a
// guest made it non-configurable) fails the command loudly and replaces the
// Worker, so the next `node` is fresh again.
// (b) What else an earlier command leaves in the realm, measured against live
// Node. Declared persisting state (compat process.md, "Shared realm across
// no-COI `node` invocations"): rifty prints exactly the declared value and Node
// does not, so any other output or a fix fails until the declaration changes.
// Everything else must match Node.

const ROOT = '/shared-realm';
const NAMES = ['require', 'module', 'exports', '__filename', '__dirname'] as const;

interface Step {
  /** Native argv after the Node executable. */
  readonly argv: readonly string[];
  /** The same process as a project command line. */
  readonly line: string;
  /** Stop the command once its stdout carries this marker (native: SIGINT). */
  readonly stopAfter?: string;
}

interface NativeRun {
  readonly code: number | null;
  readonly stdout: string;
}

interface RiftyRun {
  readonly status: string;
  readonly exitCode: number | null;
  readonly worker: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly error: string | null;
  readonly effects: { readonly applied: unknown; readonly persistence: unknown };
}

// One row per name: its type and, for an object/function, its own enumerable keys.
const typeofRows = `for (const name of ${JSON.stringify(NAMES)}) {
  const value = globalThis[name];
  const keys = typeof value === 'function' || (typeof value === 'object' && value !== null)
    ? Object.keys(value).sort().join(',') : '';
  console.log('L|' + name + ' ' + typeof value + ':' + keys);
}
`;
// Guest values for every eval binding name, with distinct descriptor shapes.
const setGuest = `const moduleGetter = () => 'guest-module';
globalThis.__guestModuleGetter = moduleGetter;
Object.defineProperty(globalThis, 'require', { value: 'guest-require', writable: false, enumerable: false, configurable: true });
Object.defineProperty(globalThis, 'module', { get: moduleGetter, enumerable: true, configurable: true });
globalThis.exports = 'guest-exports';
Object.defineProperty(globalThis, '__filename', { value: 'guest-filename', writable: true, enumerable: false, configurable: true });
Object.defineProperty(globalThis, '__dirname', { value: 'guest-dirname', writable: false, enumerable: true, configurable: true });
`;
const getGuest = `for (const name of ${JSON.stringify(NAMES)}) {
  const d = Object.getOwnPropertyDescriptor(globalThis, name);
  const shape = d === undefined ? 'absent' : 'get' in d
    ? 'accessor ' + (d.get === globalThis.__guestModuleGetter) + ' ' + typeof d.set
    : 'data ' + JSON.stringify(d.value) + ' ' + d.writable;
  console.log('L|' + name + ' ' + shape + ' ' + (d && d.enumerable) + ' ' + (d && d.configurable));
}
`;

const files: Readonly<Record<string, string>> = {
  'later.mjs': typeofRows,
  // ADR-0581: a node that changes Error.prepareStackTrace and then freezes Error.
  'hook-freeze.mjs': `import fs from 'node:fs';
fs.writeFileSync('hook-freeze.out', 'written');
Error.prepareStackTrace = () => 'BAD';
Object.freeze(Error);
console.log('L|frozen ' + Object.isFrozen(Error) + ' ' + new Error('x').stack);
`,
  'later-stack.mjs': `const d = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
console.log('L|slot ' + typeof d.value + ' ' + d.value.name + ' ' + d.writable);
console.log('L|frozen ' + Object.isFrozen(Error) + ' ' + new Error('next').stack.split('\\n')[0]);
`,
  'freeze-only.mjs': "Object.freeze(Error);\nconsole.log('L|froze');\n",
  'both-freeze-only.mjs': `import { execFileSync } from 'node:child_process';
for (const name of ['freeze-only.mjs', 'later-stack.mjs']) process.stdout.write(execFileSync(process.execPath, [name]));
`,
  // What the slot restore does not cover (review round 3, N4): the next process reads them.
  'error-shapes.mjs': `const capture = Error.captureStackTrace;
Error.captureStackTrace = function guestCapture(o) { return capture(o); };
Object.defineProperty(Error, Symbol.hasInstance, { value: () => true, configurable: true });
Error.guestStatic = 1;
Object.freeze(Error.prototype);
console.log('L|set');
`,
  'read-shapes.mjs': `console.log('L|captureStackTrace ' + Error.captureStackTrace.name);
console.log('L|hasInstance ' + ({} instanceof Error));
console.log('L|guestStatic ' + typeof Error.guestStatic);
console.log('L|prototypeFrozen ' + Object.isFrozen(Error.prototype));
`,
  // Node's side of the compound line: the same two processes, one after the other.
  'both.mjs': `import { execFileSync } from 'node:child_process';
for (const name of ['hook-freeze.mjs', 'later-stack.mjs']) process.stdout.write(execFileSync(process.execPath, [name]));
`,
  'sealed-global.mjs': 'Object.preventExtensions(globalThis);\n',
  // ADR-0594 §7: an await only on unref'd work (Node: 13, nothing after it runs).
  'late-entry.mjs': `import fs from 'node:fs';
await new Promise((r) => { AbortSignal.timeout(200).onabort = r; });
fs.writeFileSync('late.out', 'x');
console.log('L|late');
`,
  'late-import.mjs': `import fs from 'node:fs';
import('./late-dep.mjs').then(() => { fs.writeFileSync('late.out', 'x'); console.log('L|late'); });
`,
  'late-dep.mjs': 'await new Promise((r) => { AbortSignal.timeout(200).onabort = r; });\n',
  // Review r3 (F1): an import() rejects while a module of its graph stays suspended.
  'f1-main.mjs':
    "import('./f1-a.mjs').then(() => {}, (e) => console.log('L|caught ' + e.message));\n",
  'f1-a.mjs': "import './f1-b.mjs';\nimport './f1-c.mjs';\n",
  'f1-b.mjs': `import fs from 'node:fs';
await new Promise((r) => { AbortSignal.timeout(200).onabort = r; });
fs.writeFileSync('late.out', 'x');
console.log('L|late');
`,
  'f1-c.mjs': "throw new Error('c');\n",
  'exit-late.mjs': `import fs from 'node:fs';
setTimeout(() => process.exit(7), 50);
await new Promise((r) => { AbortSignal.timeout(300).onabort = r; });
fs.writeFileSync('late.out', 'x');
console.log('L|late');
`,
  'slow-next.mjs': `import fs from 'node:fs';
console.log('L|next-start');
await new Promise((r) => setTimeout(r, 600));
console.log('L|late.out ' + fs.existsSync('late.out'));
`,
  'save-channel.mjs': "globalThis.savedChannel = new MessageChannel();\nconsole.log('L|saved');\n",
  'use-channel.mjs': `const { port1, port2 } = globalThis.savedChannel;
const got = new Promise((r) => { port1.onmessage = (e) => r(e.data); });
AbortSignal.timeout(200).onabort = () => port2.postMessage('m');
console.log('L|' + (await got));
port1.close();
`,
  'claim-require.mjs': "globalThis.require = 'guest';\n",
  'frozen-guest.mjs':
    "Object.defineProperty(globalThis, '__dirname', { value: 'frozen', writable: false, configurable: false });\n",
  'later.cjs': typeofRows,
  'set-guest.mjs': setGuest,
  'get-guest.mjs': getGuest,
  // Oracle for "unchanged": what get-guest reads right after set-guest in one realm.
  'guest-oracle.mjs': "import './set-guest.mjs';\nimport './get-guest.mjs';\n",
  'counter.cjs': 'let n = 0;\nmodule.exports = { inc: () => ++n };\n',
  'counter.mjs': 'let n = 0;\nexport const inc = () => ++n;\n',
  'set-state.cjs': `globalThis.__sharedGlobal = 42;
const fs = require('node:fs');
fs.__sharedProp = 'set';
const readFile = fs.readFile;
fs.readFile = function patchedReadFile(...args) { return readFile.apply(this, args); };
require('node:module').__sharedProp = 'set';
Array.prototype.__sharedProto = 1;
process.__sharedProp = 1;
process.env.SHARED_ENV = '1';
process.on('exit', () => console.log('L|stale-exit-listener'));
process.on('sharedEvent', () => {});
process.stdout.on('sharedEvent', () => {});
require('node:events').defaultMaxListeners = 77;
require('node:diagnostics_channel').subscribe('shared-channel', () => console.log('L|staleChannelSubscriber ran'));
setInterval(() => console.log('L|stale-timer'), 5).unref();
require('./counter.cjs').inc();
`,
  'set-state.mjs': "import { inc } from './counter.mjs';\ninc();\n",
  'get-state.cjs': `const fs = require('node:fs');
const cached = Object.keys(require.cache).some((id) => id.endsWith('counter.cjs'));
const rows = {
  guestGlobal: typeof globalThis.__sharedGlobal,
  evalVar: typeof globalThis.__sharedVar,
  builtinProp: typeof fs.__sharedProp,
  builtinMethod: fs.readFile.name,
  moduleBuiltinProp: typeof require('node:module').__sharedProp,
  intrinsic: typeof [].__sharedProto,
  processProp: typeof process.__sharedProp,
  builtinState: require('node:events').defaultMaxListeners,
  channelSubscriber: require('node:diagnostics_channel').hasSubscribers('shared-channel'),
  consoleRequire: typeof globalThis.require,
  consoleImport: typeof globalThis.__riftyImport,
  riftyNamespace: typeof globalThis.__rifty,
  env: typeof process.env.SHARED_ENV,
  processListeners: process.listenerCount('exit') + process.listenerCount('sharedEvent'),
  stdioListeners: process.stdout.listenerCount('sharedEvent'),
  requireCache: cached,
  cjsCounter: require('./counter.cjs').inc(),
};
require('node:diagnostics_channel').channel('shared-channel').publish('ping');
// Leave time for a leaked 5 ms interval to print.
setTimeout(() => { for (const [k, v] of Object.entries(rows)) console.log('L|' + k + ' ' + v); }, 50);
`,
  'get-state.mjs': `import fs from 'node:fs';
import { inc } from './counter.mjs';
console.log('L|esmBuiltinMethod ' + fs.readFile.name);
console.log('L|esmCounter ' + inc());
`,
};

const STOP_SOURCE =
  "process.on('SIGINT', () => process.exit(0)); setInterval(() => {}, 1000); console.log('L|ready')";
const LATE_BINDINGS = NAMES.filter((name) => name !== 'module')
  .map((name) => `typeof ${name}`)
  .join(', ');
const LATE_SOURCE = `setTimeout(() => { console.log('L|timer', ${LATE_BINDINGS}); console.log('L|timer-module', typeof module); }, 10); process.on('exit', () => { console.log('L|exit', ${LATE_BINDINGS}); console.log('L|exit-module', typeof module); })`;

/** Eval sources avoid `"`, `$`, backslash and backtick so one shell line carries them. */
function evalStep(flag: '-e' | '-p', source: string, stopAfter?: string): Step {
  return {
    argv: [flag, source],
    line: `node ${flag} "${source}"`,
    ...(stopAfter === undefined ? {} : { stopAfter }),
  };
}

const file = (name: string): Step => ({ argv: [name], line: `node ${name}` });

interface EvalMode {
  readonly name: string;
  readonly step: Step;
  /** Rifty's declared line for an eval-step row that differs from Node, keyed by row tag. */
  readonly residual?: Readonly<Record<string, string>>;
}

const evalModes: readonly EvalMode[] = [
  { name: 'eval', step: evalStep('-e', '1') },
  { name: 'print', step: evalStep('-p', '1') },
  { name: 'eval-throw', step: evalStep('-e', "throw new Error('boom')") },
  { name: 'eval-exit', step: evalStep('-e', 'process.exit(3)') },
  { name: 'eval-stop', step: evalStep('-e', STOP_SOURCE, 'L|ready') },
  // The bindings live until the process ends: a timer and an 'exit' listener read them.
  // Residual: after the synchronous part Node reads `module` as the builtin
  // (eval_string.js addBuiltinLibsToObject, then runScriptInContext restores
  // origModule); rifty's `-e` installs no builtin-module globals.
  {
    name: 'eval-late',
    step: evalStep('-e', LATE_SOURCE),
    residual: {
      'L|timer-module': 'L|timer-module object',
      'L|exit-module': 'L|exit-module object',
    },
  },
];

async function runNative(dir: string, step: Step): Promise<NativeRun> {
  return await new Promise((resolve, reject) => {
    const env = { ...process.env };
    for (const key of ['FORCE_COLOR', 'NO_COLOR', 'NODE_OPTIONS']) delete env[key];
    const child = spawn(process.execPath, [...step.argv], { cwd: dir, env });
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      if (step.stopAfter !== undefined && stdout.includes(step.stopAfter)) child.kill('SIGINT');
    });
    child.stderr.resume();
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout }));
  });
}

async function nativeOracle(steps: readonly Step[]): Promise<NativeRun[]> {
  const dir = await mkdtemp(join(tmpdir(), 'rifty-shared-realm-'));
  try {
    for (const [path, content] of Object.entries(files)) await writeFile(join(dir, path), content);
    const runs: NativeRun[] = [];
    for (const step of steps) runs.push(await runNative(dir, step));
    return runs;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function runRifty(
  page: import('@playwright/test').Page,
  steps: readonly Step[],
): Promise<RiftyRun[]> {
  await page.goto('/no-coi-harness.html');
  return await page.evaluate(
    async ({ root, projectRoot, files, steps }) => {
      const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
      const sandbox = await createSandbox({
        requireCrossOriginIsolation: false,
        skipServiceWorker: true,
        toolchain: {
          workerUrl: `/@fs${root}/packages/workbench/src/workers/no-coi-toolchain-worker.ts`,
        },
      });
      try {
        await sandbox.fs.writeFile(`${projectRoot}/.keep`, '');
        for (const [path, content] of Object.entries(files)) {
          await sandbox.fs.writeFile(`${projectRoot}/${path}`, content);
        }
        const project = sandbox.project({ root: projectRoot });
        const runs = [];
        for (const step of steps) {
          const run = project.run(step.line);
          if (step.stopAfter !== undefined) {
            const marker = step.stopAfter;
            let seen = '';
            await Promise.race([
              new Promise<void>((resolve) => {
                run.onOutput(({ chunk }: { chunk: string }) => {
                  seen += chunk;
                  if (seen.includes(marker)) resolve();
                });
              }),
              run.completion,
            ]);
            await run.stop();
          }
          const done = await run.completion;
          runs.push({
            status: done.status,
            exitCode: done.exitCode,
            worker: done.worker,
            stdout: done.stdout,
            stderr: done.stderr,
            error: done.error?.message ?? null,
            effects: { applied: done.effects.applied, persistence: done.effects.persistence },
          });
        }
        return runs;
      } finally {
        sandbox.dispose();
      }
    },
    { root: process.cwd().replaceAll('\\', '/'), projectRoot: ROOT, files, steps },
  );
}

const rows = (stdout: string): string[] =>
  stripVTControlCharacters(stdout)
    .split('\n')
    .filter((line) => line.startsWith('L|') || /^\d+$/u.test(line));

function expectSameRealm(runs: readonly RiftyRun[], label: string): void {
  // A replaced Worker would make every later check vacuous.
  expect(
    runs.map((run) => run.worker),
    label,
  ).toEqual(runs.map(() => 'retained'));
}

function expectSameStatus(rifty: RiftyRun, native: NativeRun, step: Step, label: string): void {
  if (step.stopAfter !== undefined) {
    // A stopped command's status is the Shell's SIGINT 130 (not this seam).
    expect(rifty.status, label).toBe('cancelled');
    return;
  }
  expect({ status: rifty.status, exitCode: rifty.exitCode }, `${label}\n${rifty.stderr}`).toEqual({
    status: 'exited',
    exitCode: native.code,
  });
}

const tagOf = (line: string): string => line.split(' ')[0] ?? line;

test('Vite preserves the public child_process function names', async ({ page }) => {
  const step = evalStep(
    '-e',
    "const cp = require('node:child_process'); console.log(cp.spawn.name, cp.exec.name, cp.execFile.name, cp.fork.name)",
  );
  const [native] = await nativeOracle([step]);
  const [guest] = await runRifty(page, [step]);
  expect(native!.code).toBe(0);
  expectSameStatus(guest!, native!, step, step.line);
  expect(guest!.stdout.trim()).toBe(native!.stdout.trim());
});

for (const mode of evalModes) {
  test(`${mode.name}: a later node sees none of the [eval] bindings`, async ({ page }) => {
    test.setTimeout(120_000);
    const steps = [mode.step, file('later.mjs'), file('later.cjs')];
    const native = await nativeOracle(steps);
    const rifty = await runRifty(page, steps);
    const label = `${mode.name} vs Node ${process.version}\n${JSON.stringify({ native, rifty }, null, 2)}`;
    expectSameRealm(rifty, label);
    const residual = mode.residual ?? {};
    steps.forEach((step, index) => {
      expectSameStatus(rifty[index]!, native[index]!, step, label);
      const expected = rows(native[index]!.stdout).map((line) => residual[tagOf(line)] ?? line);
      expect(rows(rifty[index]!.stdout), `${label}\nstep ${step.line}`).toEqual(expected);
    });
    const nodeRows = native.flatMap((run) => rows(run.stdout));
    for (const [tag, line] of Object.entries(residual)) {
      expect(nodeRows.map(tagOf), `${label}\nNode prints ${tag}`).toContain(tag);
      expect(nodeRows, `${label}\nNode now prints the declared ${line}`).not.toContain(line);
    }
  });

  if (mode.name === 'eval-late') continue;
  test(`${mode.name}: a guest value under an [eval] binding name survives unchanged`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const steps = [file('set-guest.mjs'), mode.step, file('get-guest.mjs')];
    const [oracle, evalRun] = await nativeOracle([file('guest-oracle.mjs'), mode.step]);
    const rifty = await runRifty(page, steps);
    const label = `${mode.name} vs Node ${process.version}\n${JSON.stringify({ oracle, evalRun, rifty }, null, 2)}`;
    expectSameRealm(rifty, label);
    expectSameStatus(rifty[1]!, evalRun!, mode.step, label);
    expect(rows(rifty[2]!.stdout), label).toEqual(rows(oracle!.stdout));
    expect(rows(oracle!.stdout), 'oracle reads the guest values').toHaveLength(NAMES.length);
  });
}

// Declared: rifty's value of each realm state a later `node` sees — what an
// earlier command left, and rifty's own `__riftyImport`/`__rifty` globals.
const SHARED: Readonly<Record<string, string>> = {
  guestGlobal: 'number',
  evalVar: 'number',
  builtinProp: 'string',
  builtinMethod: 'patchedReadFile',
  esmBuiltinMethod: 'patchedReadFile',
  intrinsic: 'number',
  processProp: 'number',
  builtinState: '77',
  channelSubscriber: 'true',
  staleChannelSubscriber: 'ran',
  consoleImport: 'function',
  riftyNamespace: 'object',
};

test('declared shared realm: what an earlier node leaves for the next', async ({ page }) => {
  test.setTimeout(120_000);
  const steps = [
    file('set-state.cjs'),
    file('set-state.mjs'),
    evalStep('-e', 'var __sharedVar = 1'),
    file('get-state.cjs'),
    file('get-state.mjs'),
  ];
  const native = await nativeOracle(steps);
  const rifty = await runRifty(page, steps);
  const label = `vs Node ${process.version}\n${JSON.stringify({ native, rifty }, null, 2)}`;
  expectSameRealm(rifty, label);
  steps.forEach((step, index) => expectSameStatus(rifty[index]!, native[index]!, step, label));
  const later = (runs: ReadonlyArray<{ readonly stdout: string }>) =>
    runs.slice(3).flatMap((run) => rows(run.stdout));
  const fields = (lines: readonly string[]) =>
    Object.fromEntries(lines.map((line) => line.slice(2).split(' ') as [string, string]));
  const node = fields(later(native));
  const observed = fields(later(rifty));
  const compared = (shape: Record<string, string>) =>
    Object.fromEntries(Object.entries(shape).filter(([field]) => !(field in SHARED)));
  // Everything else as in Node (a leaked listener or timer prints an extra row).
  expect(compared(observed), label).toEqual(compared(node));
  for (const [field, value] of Object.entries(SHARED)) {
    expect(observed[field], `${label}\ndeclared shared ${field}`).toEqual(value);
    expect(node[field], `${label}\nNode now leaves the declared ${field}`).not.toEqual(value);
  }
});

// The eval makes its own `__dirname` non-configurable: the realm cannot return it.
const UNRESTORABLE = evalStep(
  '-e',
  "Object.defineProperty(globalThis, '__dirname', { configurable: false })",
);

test('an [eval] binding the realm cannot restore fails loudly and replaces the Worker', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const steps = [file('set-guest.mjs'), UNRESTORABLE, file('get-guest.mjs'), file('later.mjs')];
  const native = await nativeOracle(steps);
  const rifty = await runRifty(page, steps);
  const label = `vs Node ${process.version}\n${JSON.stringify({ native, rifty }, null, 2)}`;
  // Declared degradation: Node's process exits 0; rifty names the binding and replaces the realm.
  expect(native[1]!.code, label).toBe(0);
  const failed = rifty[1]!;
  expect(
    { status: failed.status, exitCode: failed.exitCode, worker: failed.worker },
    label,
  ).toEqual({ status: 'failed', exitCode: null, worker: 'replaced' });
  expect(failed.error, label).toContain('globalThis.__dirname');
  // The next `node` is fresh, as every Node process is.
  for (const index of [2, 3]) {
    expect(rifty[index]!.worker, label).toBe('retained');
    expectSameStatus(rifty[index]!, native[index]!, steps[index]!, label);
    expect(rows(rifty[index]!.stdout), label).toEqual(rows(native[index]!.stdout));
  }
});

// Declared: a non-configurable guest global an earlier command left under an
// [eval] name makes a later `-e` throw (Node's wrapper assigns, never defines).
test('a non-configurable guest global under an [eval] name fails a later eval loudly', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const steps = [file('frozen-guest.mjs'), evalStep('-e', '1'), file('later.mjs')];
  const native = await nativeOracle(steps);
  const rifty = await runRifty(page, steps);
  const label = `vs Node ${process.version}\n${JSON.stringify({ native, rifty }, null, 2)}`;
  expectSameRealm(rifty, label);
  expect(native[1]!.code, label).toBe(0);
  expect({ status: rifty[1]!.status, exitCode: rifty[1]!.exitCode }, label).toEqual({
    status: 'exited',
    exitCode: 1,
  });
  expect(rifty[1]!.stderr, label).toContain('TypeError: Cannot redefine property: __dirname');
  // The guest value persists (declared shared realm); the eval's other bindings do not.
  expect(rows(rifty[2]!.stdout), label).toEqual(
    rows(native[2]!.stdout).map((line) =>
      line.startsWith('L|__dirname ') ? 'L|__dirname string:' : line,
    ),
  );
});

// Any `node` that makes globalThis non-extensible: the console mirror cannot return.
test('a node that makes globalThis non-extensible fails loudly and replaces the Worker', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const steps = [file('sealed-global.mjs'), file('later.mjs')];
  const native = await nativeOracle(steps);
  const rifty = await runRifty(page, steps);
  const label = `vs Node ${process.version}\n${JSON.stringify({ native, rifty }, null, 2)}`;
  expect(native[0]!.code, label).toBe(0);
  const failed = rifty[0]!;
  expect(
    { status: failed.status, exitCode: failed.exitCode, worker: failed.worker },
    label,
  ).toEqual({ status: 'failed', exitCode: null, worker: 'replaced' });
  expect(failed.error, label).toContain('globalThis.require');
  expect(rifty[1]!.worker, label).toBe('retained');
  expectSameStatus(rifty[1]!, native[1]!, steps[1]!, label);
  expect(rows(rifty[1]!.stdout), label).toEqual(rows(native[1]!.stdout));
});

// Rifty's console eval (ADR-0418 §6) keeps its `require` between commands; a
// guest that claimed the name keeps it (declared shared realm).
test('console eval keeps its require around project-command node', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/no-coi-harness.html');
  const seen = await page.evaluate(
    async ({ root, projectRoot, files }) => {
      const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
      const sandbox = await createSandbox({
        requireCrossOriginIsolation: false,
        skipServiceWorker: true,
        toolchain: {
          workerUrl: `/@fs${root}/packages/workbench/src/workers/no-coi-toolchain-worker.ts`,
        },
      });
      try {
        await sandbox.fs.writeFile(`${projectRoot}/.keep`, '');
        for (const [path, content] of Object.entries(files)) {
          await sandbox.fs.writeFile(`${projectRoot}/${path}`, content);
        }
        const project = sandbox.project({ root: projectRoot });
        const probe = async (): Promise<string> => {
          await sandbox.runtime.eval(
            `__rifty.require('node:fs').writeFileSync('${projectRoot}/console.txt', typeof require === 'function' ? 'require ' + typeof require('node:fs').readFileSync : typeof require)`,
          );
          return await project.fs.readFile('console.txt', 'utf8');
        };
        const out = [await probe()];
        for (const line of [
          'node -e "1"',
          'node later.mjs',
          'node later.cjs',
          'node claim-require.mjs',
        ]) {
          const done = await project.run(line).completion;
          out.push(`${line} ${done.status} ${done.worker}: ${await probe()}`);
        }
        return out;
      } finally {
        sandbox.dispose();
      }
    },
    { root: process.cwd().replaceAll('\\', '/'), projectRoot: ROOT, files },
  );
  expect(seen).toEqual([
    'require function',
    'node -e "1" exited retained: require function',
    'node later.mjs exited retained: require function',
    'node later.cjs exited retained: require function',
    'node claim-require.mjs exited retained: string',
  ]);
});

// ADR-0581 (PR #487 review rounds 1–2): a node that changed Error.prepareStackTrace and froze
// Error leaves the realm unable to start the next process with Node's default. Its own status
// and its flushed effects stand; the Worker is replaced, the next command sees Node's default.
test('a node that hooks Error.prepareStackTrace and freezes Error keeps its result; the next node is fresh', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const steps = [file('hook-freeze.mjs'), file('later-stack.mjs')];
  const native = await nativeOracle(steps);
  const rifty = await runRifty(page, steps);
  const label = `vs Node ${process.version}\n${JSON.stringify({ native, rifty }, null, 2)}`;
  const retired = rifty[0]!;
  expectSameStatus(retired, native[0]!, steps[0]!, label);
  expect(retired.worker, label).toBe('replaced');
  expect(rows(retired.stdout), label).toEqual(rows(native[0]!.stdout));
  expect(retired.effects.persistence, label).not.toBe('unknown');
  expect(rifty[1]!.worker, label).toBe('retained');
  expectSameStatus(rifty[1]!, native[1]!, steps[1]!, label);
  expect(rows(rifty[1]!.stdout), label).toEqual(rows(native[1]!.stdout));
});

// Declared (owner backlog distribution/no-coi-node-process-realm): within one shell line the
// realm cannot be replaced between two in-place processes, so the second one is refused by
// name instead of running with the first one's frozen hook (Node: a fresh process).
test('a later node in the same command after the realm retired is refused loudly', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const steps: Step[] = [
    { argv: ['both.mjs'], line: 'node hook-freeze.mjs && node later-stack.mjs' },
    file('later-stack.mjs'),
  ];
  const native = await nativeOracle(steps);
  const rifty = await runRifty(page, steps);
  const label = `vs Node ${process.version}\n${JSON.stringify({ native, rifty }, null, 2)}`;
  expect(native[0]!.code, label).toBe(0);
  const compound = rifty[0]!;
  expect(rows(compound.stdout), label).toEqual(rows(native[0]!.stdout).slice(0, 1));
  expect(compound.stderr, label).toContain('no-coi.nodeAfterRetiredRealm');
  expect(compound.worker, label).toBe('replaced');
  expect(rifty[1]!.worker, label).toBe('retained');
  expect(rows(rifty[1]!.stdout), label).toEqual(rows(native[1]!.stdout));
});

// Declared (review round 3, S1; owner backlog distribution/no-coi-node-process-realm): a node
// that froze Error without changing a slot's value is followed in the same line by the next
// in-place node as on main; that node sees the frozen Error (Node: a fresh one). The realm
// retires after the command, so the next command is fresh.
test('a later node in the same command after only a frozen Error runs, seeing it frozen', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const steps: Step[] = [
    { argv: ['both-freeze-only.mjs'], line: 'node freeze-only.mjs && node later-stack.mjs' },
    file('later-stack.mjs'),
  ];
  const native = await nativeOracle(steps);
  const rifty = await runRifty(page, steps);
  const label = `vs Node ${process.version}\n${JSON.stringify({ native, rifty }, null, 2)}`;
  expectSameStatus(rifty[0]!, native[0]!, steps[0]!, label);
  expect(rows(native[0]!.stdout), label).toEqual([
    'L|froze',
    'L|slot function ErrorPrepareStackTrace true',
    'L|frozen false Error: next',
  ]);
  // Declared: the second process runs in the frozen realm.
  expect(rows(rifty[0]!.stdout), label).toEqual([
    'L|froze',
    'L|slot function ErrorPrepareStackTrace false',
    'L|frozen true Error: next',
  ]);
  expect(rifty[0]!.worker, label).toBe('replaced');
  expect(rows(rifty[1]!.stdout), label).toEqual(rows(native[1]!.stdout));
});

// Declared (review round 3, N4; owner backlog distribution/no-coi-node-process-realm): what
// the restore does not cover reaches the next command's node; Node starts fresh.
test('Error shapes the restore does not cover reach the next node', async ({ page }) => {
  test.setTimeout(120_000);
  const steps = [file('error-shapes.mjs'), file('read-shapes.mjs')];
  const native = await nativeOracle(steps);
  const rifty = await runRifty(page, steps);
  const label = `vs Node ${process.version}\n${JSON.stringify({ native, rifty }, null, 2)}`;
  expectSameRealm(rifty, label);
  expect(rows(native[1]!.stdout), label).toEqual([
    'L|captureStackTrace captureStackTrace',
    'L|hasInstance false',
    'L|guestStatic undefined',
    'L|prototypeFrozen false',
  ]);
  expect(rows(rifty[1]!.stdout), label).toEqual([
    'L|captureStackTrace guestCapture',
    'L|hasInstance true',
    'L|guestStatic number',
    'L|prototypeFrozen true',
  ]);
});

// Declared ceiling (ADR-0594 §7, owner backlog runtime-js/no-coi-suspended-evaluation-holds;
// kill: a realm per run): the shared realm cannot make sure an ended run's code never runs
// again, so a suspended evaluation holds the loop, as on main. Node ends the first run with 13
// and nothing after the await; here it runs on. Red when that lands: pinned to today's outcome.
for (const first of ['late-entry.mjs', 'late-import.mjs']) {
  test(`${first}: an await on unref'd work runs on and exits 0, as on main (Node: 13)`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const steps = [file(first), file('slow-next.mjs')];
    const rifty = await runRifty(page, steps);
    const label = JSON.stringify(rifty, null, 2);
    expect({ status: rifty[0]!.status, exitCode: rifty[0]!.exitCode }, label).toEqual({
      status: 'exited',
      exitCode: 0,
    });
    expect(rifty[0]!.worker, label).toBe('retained');
    expect(rows(rifty[0]!.stdout), label).toEqual(['L|late']);
    expect(rows(rifty[1]!.stdout), label).toEqual(['L|next-start', 'L|late.out true']);
  });
}

// Review r3 (Sol): an exit() while the evaluation is suspended still waits for it, as on main
// (Node: 7, nothing after the await); it never resumes in the next run.
test('exit() during a suspended evaluation: its continuation runs before the run ends, as on main', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const rifty = await runRifty(page, [file('exit-late.mjs'), file('slow-next.mjs')]);
  const label = JSON.stringify(rifty, null, 2);
  expect(rifty[0]!.exitCode, label).toBe(7);
  expect(rows(rifty[0]!.stdout), label).toEqual(['L|late']);
  expect(rows(rifty[1]!.stdout), label).toEqual(['L|next-start', 'L|late.out true']);
});

// main's defect, kept (owner backlog runtime-js/no-coi-suspended-evaluation-holds): the run ends
// when its import() settles; the suspended module resumes inside the next run (Node: none of it).
test("an import() rejected while its graph's module is suspended: that module resumes in the next run, as on main", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const rifty = await runRifty(page, [file('f1-main.mjs'), file('slow-next.mjs')]);
  const label = JSON.stringify(rifty, null, 2);
  expect(
    rifty.map((run) => run.exitCode),
    label,
  ).toEqual([0, 0]);
  expect(rows(rifty[0]!.stdout), label).toEqual(['L|caught c']);
  expect(rows(rifty[1]!.stdout), label).toEqual(['L|next-start', 'L|late', 'L|late.out true']);
});

test('runBin: exit() during a suspended evaluation, then the next run, as on main', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto('/no-coi-harness.html');
  const runs = await page.evaluate(
    async ({ root, files }) => {
      const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
      const sandbox = await createSandbox({
        requireCrossOriginIsolation: false,
        skipServiceWorker: true,
        toolchain: {
          workerUrl: `/@fs${root}/packages/workbench/src/workers/no-coi-toolchain-worker.ts`,
        },
      });
      let stdout = '';
      const off = sandbox.runtime.on((event: { type: string; chunk?: string }) => {
        if (event.type === 'stdout') stdout += event.chunk ?? '';
      });
      try {
        const out: { exitCode: number; stdout: string }[] = [];
        for (const name of ['exit-late.mjs', 'slow-next.mjs']) {
          await sandbox.fs.writeFile(`/bin-late/${name}`, files[name] ?? '');
          // An installed bin (runBin's admission) that imports the program.
          const binPath = `/bin-late/node_modules/.bin/${name.replace('.mjs', '')}`;
          await sandbox.fs.writeFile(binPath, `#!/usr/bin/env node\nimport('../../${name}');\n`);
          stdout = '';
          const { exitCode } = await sandbox.toolchain.runBin({
            cwd: '/bin-late',
            binPath,
            args: [],
          });
          out.push({ exitCode, stdout });
        }
        return out;
      } finally {
        off();
        sandbox.dispose();
      }
    },
    { root: process.cwd().replaceAll('\\', '/'), files },
  );
  const label = JSON.stringify(runs, null, 2);
  expect(
    runs.map((run) => run.exitCode),
    label,
  ).toEqual([7, 0]);
  expect(rows(runs[0]!.stdout), label).toEqual(['L|late']);
  expect(rows(runs[1]!.stdout), label).toEqual(['L|next-start', 'L|late.out true']);
});

test("in one shell line the next node starts after the first one's await ran, as on main", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const steps: Step[] = [
    { argv: ['late-entry.mjs'], line: 'node late-entry.mjs; node slow-next.mjs' },
  ];
  const rifty = await runRifty(page, steps);
  const label = JSON.stringify(rifty, null, 2);
  expect(rifty[0]!.exitCode, label).toBe(0);
  expect(rows(rifty[0]!.stdout), label).toEqual(['L|late', 'L|next-start', 'L|late.out true']);
});

// Review r2: a channel an earlier run left on the realm marks nothing; the hold does not need it.
test('an await on a message from a channel an earlier run made runs on', async ({ page }) => {
  test.setTimeout(120_000);
  const rifty = await runRifty(page, [file('save-channel.mjs'), file('use-channel.mjs')]);
  const label = JSON.stringify(rifty, null, 2);
  expect(
    rifty.map((run) => run.exitCode),
    label,
  ).toEqual([0, 0]);
  expect(rows(rifty[1]!.stdout), label).toEqual(['L|m']);
});

for (const mode of ['restorable', 'locked', 'failed'] as const) {
  test(`runBin restores process identity after a ${mode} change`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/no-coi-harness.html');
    const locked = mode !== 'restorable';
    const observed = await page.evaluate(
      async ({ root, locked, failure }) => {
        const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
        const sandbox = await createSandbox({
          requireCrossOriginIsolation: false,
          skipServiceWorker: true,
          toolchain: {
            workerUrl: `/@fs${root}/tests/no-coi/fixtures/no-coi-toolchain-memory-worker.ts`,
          },
        });
        let stdout = '';
        let resets = 0;
        const off = sandbox.runtime.on(
          (event: { type: string; chunk?: string; reason?: string }) => {
            if (event.type === 'stdout') stdout += event.chunk ?? '';
            if (event.type === 'exit' && event.reason === 'reset') resets++;
          },
        );
        const cwd = '/bin-identity';
        const path = (name: string) => `${cwd}/node_modules/.bin/${name}`;
        const show = `const os = require('node:os');
        console.log(JSON.stringify([process.arch, os.arch(), process.platform, os.platform(), os.machine()]));`;
        try {
          for (const name of ['change', 'read']) {
            await sandbox.fs.writeFile(
              path(name),
              `#!/usr/bin/env node\nimport('../../${name}.cjs');\n`,
            );
          }
          await sandbox.fs.writeFile(
            `${cwd}/change.cjs`,
            `globalThis.oldRealm = true;
          Object.defineProperty(process, 'arch', { value: 'old', configurable: ${!locked} });
          delete process.platform;
          ${show}
          require('node:fs').writeFileSync('marker', 'saved');
          ${failure ? "new (require('node:worker_threads').Worker)('./read.cjs');" : ''}
          process.exitCode = ${locked ? 9 : 7};`,
          );
          await sandbox.fs.writeFile(
            `${cwd}/read.cjs`,
            `${show}
          console.log(typeof globalThis.oldRealm, require('node:fs').readFileSync('marker', 'utf8'));`,
          );
          const results = [];
          for (const name of ['change', 'read']) {
            const task = sandbox.toolchain.runBin({ cwd, binPath: path(name), args: [] });
            results.push(
              await (failure
                ? task.catch(
                    (error: { feature?: string; code?: string }) => error.feature ?? error.code,
                  )
                : task),
            );
          }
          return { stdout, resets, results };
        } finally {
          off();
          sandbox.dispose();
        }
      },
      { root: process.cwd().replaceAll('\\', '/'), locked, failure: mode === 'failed' },
    );
    if (mode === 'failed') {
      expect(observed).toEqual({
        results: ['worker_threads.Worker', 'RUNTIME_NOT_RUNNING'],
        resets: 0,
        stdout: '["old","old",null,null,"wasm32"]\n',
      });
      return;
    }
    expect(observed).toEqual({
      results: [{ exitCode: locked ? 9 : 7 }, { exitCode: 0 }],
      resets: locked ? 1 : 0,
      stdout: `["old","old",null,null,"wasm32"]\n["wasm32","wasm32","rifty","rifty","wasm32"]\n${locked ? 'undefined' : 'boolean'} saved\n`,
    });
  });
}
