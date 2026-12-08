// #665: a kernel Worker ended while its ESM loader parses CommonJS aborts Node 24.14–24.18. The
// runner launches the kernel entry bundled, without tsx; these rows hold that no CommonJS is
// imported from ESM in that thread, and that the build and the bundle refuse a change bringing it back.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import { afterAll, describe, expect, it } from 'vitest';
import {
  BUNDLE_BANNER,
  CJS_FROM_ESM_REFUSED,
  buildKernelWorkerBundle,
  checkBundleInputs,
  kernelWorkerLaunch,
} from './kernel-worker-bundle.ts';

const fixtures = new URL('../fixtures/kernel-worker-bundle/', import.meta.url);
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'rifty-kernel-bundle-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Boots `url` in a Worker with the load recorder first, then sends it a message that is not
 * `init`: the kernel entry's only listener, registered by its last top-level statement, throws on
 * it. That error is the end of the boot — read the loads then.
 */
async function bootLoads(url: URL, execArgv: readonly string[], name: string): Promise<string[]> {
  const log = join(dir, `${name}.loads`);
  const recorder = new URL(`record-loads.mjs?log=${encodeURIComponent(log)}`, fixtures);
  const worker = new Worker(url, {
    execArgv: ['--import', recorder.href, ...execArgv],
    workerData: { files: {}, nodeCliEvalVfsAudit: false },
  });
  worker.postMessage({ type: 'not-init' });
  const error = await new Promise<Error>((resolve) => worker.once('error', resolve));
  expect(error.message).toBe('worker-env kernel adapter expected one init message');
  await worker.terminate();
  return readFileSync(log, 'utf8').trim().split('\n');
}

const cjsFromEsm = (loads: readonly string[]): string[] =>
  loads
    .filter((line) => /^commonjs[^\t]*\timport\t/.test(line))
    .map((line) => line.split('\t')[2] ?? line);

describe('kernel Worker bundle (#665)', () => {
  // A full bundle build plus two Worker boots, one through tsx: 4.1 s locally at load 8.3.
  it(
    'the launched kernel entry imports no CommonJS from ESM; the tsx source entry imports esbuild',
    {
      timeout: 30_000,
    },
    async () => {
      const launch = kernelWorkerLaunch((await buildKernelWorkerBundle(join(dir, 'kernel'))).href);
      const bundled = await bootLoads(launch.url, launch.execArgv, 'bundle');
      expect(bundled).toContain(`module\timport\t${launch.url.href}`);
      expect(cjsFromEsm(bundled)).toEqual([]);

      // The entry as launched before #665: its boot is where cjs_lexer ran.
      const source = new URL('./worker-env-kernel-worker.ts', import.meta.url);
      const viaTsx = cjsFromEsm(await bootLoads(source, ['--import', 'tsx'], 'tsx'));
      expect(viaTsx.some((url) => url.endsWith('/node_modules/esbuild/lib/main.js'))).toBe(true);
    },
  );

  it('a bundled thread refuses CommonJS imported from ESM, not CommonJS required', async () => {
    const out = join(dir, 'lazy-cjs.mjs');
    await build({
      entryPoints: [fileURLToPath(new URL('lazy-cjs.mjs', fixtures))],
      outfile: out,
      bundle: true,
      platform: 'node',
      format: 'esm',
      banner: { js: BUNDLE_BANNER },
      logLevel: 'silent',
    });
    const dep = new URL('dep.cjs', fixtures);
    const worker = new Worker(out, {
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
