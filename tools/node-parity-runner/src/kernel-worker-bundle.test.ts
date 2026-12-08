// #665: a kernel Worker ended while its ESM loader parses CommonJS aborts Node 24.14–24.18. The
// runner starts the kernel entry bundled with no preload (no execArgv, env without NODE_OPTIONS),
// and the entry refuses CommonJS a preload loaded (a launch put back on tsx reds every
// physical-Worker case, `case-bounds.test.ts` rows included). These rows hold
// that no CommonJS is imported from ESM in that thread, and that the build and the bundle refuse a
// change bringing it back.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import { afterAll, describe, expect, it } from 'vitest';
import {
  CJS_FROM_ESM_REFUSED,
  KERNEL_BUNDLE_OPTIONS,
  buildKernelWorkerBundle,
  checkBundleInputs,
} from './kernel-worker-bundle.ts';
import { runInRifty } from './run-in-rifty.ts';

const fixtures = new URL('../fixtures/kernel-worker-bundle/', import.meta.url);
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'rifty-kernel-bundle-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const NOT_INIT = 'worker-env kernel adapter expected one init message';

/** The entry's refusal of CommonJS a preload loaded. */
const PRELOAD_REFUSED =
  /^kernel worker: CommonJS loaded before its top level \(\d+, first .+\): a preload ran; the runner starts this entry as its bundle with none \(kernel-worker-bundle\.ts, #665\)$/;

/**
 * Boots `url` with `execArgv` (and `NODE_OPTIONS`, when given), then sends it a message that is not `init`: the kernel entry's only
 * listener, registered by its last top-level statement, throws on it. Resolves the boot's error
 * (that one, or an earlier refusal).
 */
async function bootError(
  url: URL,
  execArgv: readonly string[],
  nodeOptions?: string,
): Promise<string> {
  const worker = new Worker(url, {
    execArgv: [...execArgv],
    ...(nodeOptions === undefined ? {} : { env: { ...process.env, NODE_OPTIONS: nodeOptions } }),
    workerData: { files: {}, nodeCliEvalVfsAudit: false },
  });
  worker.postMessage({ type: 'not-init' });
  const error = await new Promise<Error>((resolve) => worker.once('error', resolve));
  await worker.terminate();
  return error.message;
}

/** Whether a load record has esbuild's CommonJS imported from ESM (tsx's preload). */
const esbuildCjsFromEsm = (log: string): boolean =>
  readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .some((line) =>
      /^commonjs[^\t]*\timport\t.*\/node_modules\/esbuild\/lib\/main\.js$/.test(line),
    );

describe('kernel Worker bundle (#665)', () => {
  // A full bundle build plus two Worker boots, one through tsx: 10.9 s locally at load ~6.
  it(
    'the bundle boots as the runner starts it, refusing no CommonJS; the entry refuses a preload (execArgv, quoted NODE_OPTIONS)',
    {
      timeout: 30_000,
    },
    async () => {
      // As `run-in-rifty.ts` starts it: the bundle, `execArgv: []`. A CommonJS import from ESM
      // during this boot would end it with the banner's refusal instead.
      const bundle = await buildKernelWorkerBundle(join(dir, 'kernel'));
      expect(await bootError(bundle, [])).toBe(NOT_INIT);

      // The launch before #665: tsx's preload imports esbuild's CommonJS from ESM (where cjs_lexer
      // ran), and the entry then refuses the CommonJS it finds loaded.
      const tsxLog = join(dir, 'tsx.loads');
      const recorder = new URL(`record-loads.mjs?log=${encodeURIComponent(tsxLog)}`, fixtures);
      const source = new URL('./worker-env-kernel-worker.ts', import.meta.url);
      const execArgv = ['--import', recorder.href, '--import', 'tsx'];
      expect(await bootError(source, execArgv)).toMatch(PRELOAD_REFUSED);
      expect(esbuildCjsFromEsm(tsxLog)).toBe(true);

      // The same preload through NODE_OPTIONS (quoted, as Node allows) reaches the bundle started
      // with `execArgv: []`.
      const envLog = join(dir, 'node-options.loads');
      const envRecorder = new URL(`record-loads.mjs?log=${encodeURIComponent(envLog)}`, fixtures);
      const nodeOptions = `"--import=${envRecorder.href}" "--import=tsx"`;
      expect(await bootError(bundle, [], nodeOptions)).toMatch(PRELOAD_REFUSED);
      expect(esbuildCjsFromEsm(envLog)).toBe(true);
    },
  );

  // One physical child: a case Worker plus one kernel thread, ~3 s locally.
  it(
    'no NODE_OPTIONS preload or loader reaches a kernel thread the runner starts',
    { timeout: 60_000 },
    async () => {
      const log = join(dir, 'node-options.log');
      writeFileSync(log, '');
      const options = new URL('node-options/', fixtures);
      const saved = { NODE_OPTIONS: process.env.NODE_OPTIONS, log: process.env.RIFTY_PRELOAD_LOG };
      // A debugger's `--require` bootloader, and a preload registering an async loader (r4 probe).
      process.env.NODE_OPTIONS = `--require "${fileURLToPath(new URL('require-preload.cjs', options))}" "--import=${new URL('register-loader.mjs', options).href}"`;
      process.env.RIFTY_PRELOAD_LOG = log;
      let stdout: string;
      try {
        stdout = await runInRifty({
          kind: 'child-worker',
          expectedPhysicalWorkers: 1,
          cwd: '/project',
          setup: { files: { 'project/quick.js': "process.stdout.write('q');" } },
          code: `
            const child = require('node:child_process').spawn('node', ['quick.js']);
            let out = '';
            child.stdout.on('data', (chunk) => { out += chunk; });
            child.once('close', (code) => console.log(out + ':' + code));
          `,
        });
      } finally {
        for (const [name, value] of [
          ['NODE_OPTIONS', saved.NODE_OPTIONS],
          ['RIFTY_PRELOAD_LOG', saved.log],
        ] as const) {
          if (value === undefined) Reflect.deleteProperty(process.env, name);
          else process.env[name] = value;
        }
      }
      expect(stdout).toBe('q:0\n');
      const lines = readFileSync(log, 'utf8').trim().split('\n');
      // The preloads ran in the case Worker (the row is live), none in the kernel thread.
      expect(lines).toEqual(expect.arrayContaining(['require\tother', 'import\tother']));
      expect(lines.filter((line) => line.includes('\tkernel'))).toEqual([]);
    },
  );

  it('a thread built with the bundle options refuses CommonJS imported from ESM, not CommonJS required', async () => {
    // The fixture's lazy `import()` is not a literal (left to Node's loader): built with
    // `KERNEL_BUNDLE_OPTIONS` (banner included) but without the input check, which refuses it.
    const outdir = join(dir, 'lazy-cjs');
    await build({
      ...KERNEL_BUNDLE_OPTIONS,
      entryPoints: { 'lazy-cjs': fileURLToPath(new URL('lazy-cjs.mjs', fixtures)) },
      outdir,
    });
    const dep = new URL('dep.cjs', fixtures);
    const worker = new Worker(join(outdir, 'lazy-cjs.mjs'), {
      execArgv: [],
      workerData: { importSpecifier: dep.href, requirePath: fileURLToPath(dep) },
    });
    const reply = await new Promise((resolve) => worker.once('message', resolve));
    await worker.terminate();
    expect(reply).toEqual({
      imported: expect.stringContaining(`${CJS_FROM_ESM_REFUSED} (${dep.href})`),
      required: 42,
    });
  });

  it('the bundle evaluates what Node evaluates: a sideEffects: false module, a PURE call', async () => {
    const outdir = join(dir, 'side-effects');
    await build({
      ...KERNEL_BUNDLE_OPTIONS,
      entryPoints: { 'side-effects': fileURLToPath(new URL('side-effects.mjs', fixtures)) },
      outdir,
    });
    const worker = new Worker(join(outdir, 'side-effects.mjs'), { execArgv: [] });
    const reply = await new Promise((resolve) => worker.once('message', resolve));
    await worker.terminate();
    expect(reply).toEqual(['module of a sideEffects: false package', 'call marked PURE']);
  });

  it('the build refuses an import() it cannot inline and a location read on neither list', async () => {
    for (const [fixture, problem] of [
      ['non-literal-import.ts', 'not a string literal, so not inlined: '],
      ['unlisted-location.ts', 'location token, on neither list: '],
    ] as const) {
      const entry = fileURLToPath(new URL(fixture, fixtures));
      await expect(buildKernelWorkerBundle(join(dir, fixture), entry)).rejects.toThrow(
        `${problem}tools/node-parity-runner/fixtures/kernel-worker-bundle/${fixture}`,
      );
    }
  });

  it('the check refuses a CommonJS dependency left external and imported lazily', async () => {
    const result = await build({
      absWorkingDir: repo,
      entryPoints: [fileURLToPath(new URL('external-lazy.ts', fixtures))],
      bundle: true,
      platform: 'node',
      format: 'esm',
      external: ['esbuild'],
      write: false,
      metafile: true,
      outdir: dir,
      logLevel: 'silent',
    });
    const problems = checkBundleInputs(
      result.metafile,
      (path) => readFileSync(join(repo, path), 'utf8'),
      [],
    );
    expect(problems).toContain(
      "external dynamic-import 'esbuild' from tools/node-parity-runner/fixtures/kernel-worker-bundle/external-lazy.ts: not a builtin",
    );
  });
});
