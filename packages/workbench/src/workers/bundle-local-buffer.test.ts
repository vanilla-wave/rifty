import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  KERNEL_PROCESS_SPEC_KEY,
  type KernelProcessSpec,
  publishKernelProcessSpec,
} from '@riftydev/kernel';
import { Buffer as RuntimeJsBuffer } from '@riftydev/runtime-js/builtins/buffer';
import { build } from 'esbuild';
import { afterEach, describe, expect, it } from 'vitest';
import { DUAL_RUNTIME_REALM_ERROR, assertSingleRuntimeRealm } from './worker-runtime-globals.ts';

const dir = new URL('.', import.meta.url);
const read = (name: string): string => readFileSync(fileURLToPath(new URL(name, dir)), 'utf8');
const workersDir = fileURLToPath(dir);
const repoRoot = resolve(workersDir, '../../../..');

describe('assertSingleRuntimeRealm — refuses dual-copy worker bundles loudly', () => {
  const saved = (globalThis as { Buffer?: unknown }).Buffer;
  afterEach(() => {
    (globalThis as { Buffer?: unknown }).Buffer = saved;
  });

  it('passes when globalThis.Buffer is the same module instance or unset, and throws on a foreign copy', () => {
    (globalThis as { Buffer?: unknown }).Buffer = RuntimeJsBuffer;
    expect(() => assertSingleRuntimeRealm()).not.toThrow();

    (globalThis as { Buffer?: unknown }).Buffer = undefined;
    expect(() => assertSingleRuntimeRealm()).not.toThrow();

    class ForeignBuffer extends Uint8Array {}
    (globalThis as { Buffer?: unknown }).Buffer = ForeignBuffer;
    let caught: unknown;
    try {
      assertSingleRuntimeRealm();
    } catch (error) {
      caught = error;
    } finally {
      (globalThis as { Buffer?: unknown }).Buffer = saved;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe(DUAL_RUNTIME_REALM_ERROR);
  });

  it('real bundles: two separately built entries throw at child boot; one ESM splitting graph boots', async () => {
    const work = mkdtempSync(join(tmpdir(), 'rifty-dual-runtime-'));
    const hostSrc = join(work, 'host.ts');
    const childSrc = join(work, 'child.ts');
    const runtimeBufferPath = resolve(repoRoot, 'packages/runtime-js/src/builtins/buffer.ts');
    writeFileSync(
      hostSrc,
      [
        `import { Buffer } from ${JSON.stringify(runtimeBufferPath)};`,
        'export function installHost(): unknown {',
        '  (globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;',
        '  return Buffer;',
        '}',
      ].join('\n'),
    );
    writeFileSync(
      childSrc,
      [
        `import { Buffer } from ${JSON.stringify(runtimeBufferPath)};`,
        `import { assertSingleRuntimeRealm } from ${JSON.stringify(resolve(workersDir, 'worker-runtime-globals.ts'))};`,
        'export function bootChild(): unknown {',
        '  assertSingleRuntimeRealm();',
        '  return Buffer;',
        '}',
      ].join('\n'),
    );

    const common = {
      absWorkingDir: repoRoot,
      bundle: true,
      format: 'esm' as const,
      platform: 'browser' as const,
      target: 'es2022',
      nodePaths: [resolve(repoRoot, 'packages/workbench/node_modules')],
    };

    try {
      // 1. Per-entry bundling (separate builds): each bundle carries its own @riftydev/io Buffer.
      const sepDir = join(work, 'separate');
      await build({
        ...common,
        entryPoints: { host: hostSrc },
        outdir: sepDir,
        entryNames: '[name].mjs',
      });
      await build({
        ...common,
        entryPoints: {
          child: childSrc,
          'node-entry-main': resolve(workersDir, 'node-entry-main.ts'),
        },
        outdir: sepDir,
        entryNames: '[name].mjs',
        external: ['node:*'],
      });
      // Also bundle owner, dev-server, and ts-lsp bootstraps separately so all four child
      // call sites are proven to refuse split-runtime compositions before any child code runs.
      const builtinAliases = {
        os: resolve(repoRoot, 'packages/runtime-js/src/builtins/os.ts'),
        path: resolve(repoRoot, 'packages/runtime-js/src/builtins/path.ts'),
        perf_hooks: resolve(repoRoot, 'packages/runtime-js/src/builtins/perf_hooks.ts'),
        fs: resolve(repoRoot, 'packages/runtime-js/src/builtins/fs.ts'),
      };
      await build({
        ...common,
        entryPoints: { 'owner-worker': resolve(workersDir, 'workbench-owner-bootstrap.ts') },
        outdir: sepDir,
        entryNames: '[name].mjs',
        external: ['node:*'],
      });
      await build({
        ...common,
        entryPoints: { 'dev-server-worker': resolve(workersDir, 'dev-server-child-bootstrap.ts') },
        outdir: sepDir,
        entryNames: '[name].mjs',
        external: ['node:*'],
      });
      await build({
        ...common,
        entryPoints: { 'typescript-worker': resolve(workersDir, 'ts-lsp-worker-entry.ts') },
        outdir: sepDir,
        entryNames: '[name].mjs',
        alias: builtinAliases,
        define: { __filename: '"/typescript.js"', __dirname: '"/"' },
        external: ['node:*'],
      });

      const sepHost = (await import(pathToFileURL(join(sepDir, 'host.mjs')).href)) as {
        installHost(): unknown;
      };
      const sepChild = (await import(pathToFileURL(join(sepDir, 'child.mjs')).href)) as {
        bootChild(): unknown;
      };
      const sepNodeMain = (await import(
        pathToFileURL(join(sepDir, 'node-entry-main.mjs')).href
      )) as {
        runNodeEntryBootstrap(): Promise<void>;
      };

      const specKey = KERNEL_PROCESS_SPEC_KEY;
      const hadSpec = Object.prototype.hasOwnProperty.call(globalThis, specKey);
      const savedSpec = Reflect.get(globalThis, specKey);
      let childError: unknown;
      let nodeMainError: unknown;
      let ownerError: unknown;
      let devServerError: unknown;
      let tsLspError: unknown;
      try {
        sepHost.installHost();
        try {
          sepChild.bootChild();
        } catch (err) {
          childError = err;
        }
        try {
          await sepNodeMain.runNodeEntryBootstrap();
        } catch (err) {
          nodeMainError = err;
        }
        try {
          await import(pathToFileURL(join(sepDir, 'owner-worker.mjs')).href);
        } catch (err) {
          ownerError = err;
        }
        publishKernelProcessSpec({
          pid: 1,
          ppid: 0,
          argv: ['node'],
          env: {},
          cwd: '/',
          stdio: {} as KernelProcessSpec['stdio'],
        });
        try {
          await import(pathToFileURL(join(sepDir, 'dev-server-worker.mjs')).href);
        } catch (err) {
          devServerError = err;
        }
        try {
          await import(pathToFileURL(join(sepDir, 'typescript-worker.mjs')).href);
        } catch (err) {
          tsLspError = err;
        }
        Reflect.deleteProperty(globalThis, 'Buffer');
        await expect(sepNodeMain.runNodeEntryBootstrap()).rejects.toThrow(
          'kernel did not install globalThis.Buffer',
        );
      } finally {
        (globalThis as { Buffer?: unknown }).Buffer = saved;
        if (hadSpec) {
          Object.defineProperty(globalThis, specKey, {
            value: savedSpec,
            writable: false,
            configurable: true,
            enumerable: false,
          });
        } else {
          Reflect.deleteProperty(globalThis, specKey);
        }
      }

      expect((childError as Error)?.message).toBe(DUAL_RUNTIME_REALM_ERROR);
      expect((nodeMainError as Error)?.message).toBe(DUAL_RUNTIME_REALM_ERROR);
      expect((ownerError as Error)?.message).toBe(DUAL_RUNTIME_REALM_ERROR);
      expect((devServerError as Error)?.message).toBe(DUAL_RUNTIME_REALM_ERROR);
      expect((tsLspError as Error)?.message).toBe(DUAL_RUNTIME_REALM_ERROR);

      // 2. One shared ESM splitting graph: host and child share one @riftydev/io Buffer chunk.
      const sharedDir = join(work, 'shared');
      await build({
        ...common,
        splitting: true,
        entryPoints: { host: hostSrc, child: childSrc },
        outdir: sharedDir,
        entryNames: '[name].mjs',
        chunkNames: 'chunk-[hash].mjs',
      });
      const sharedHost = (await import(pathToFileURL(join(sharedDir, 'host.mjs')).href)) as {
        installHost(): unknown;
      };
      const sharedChild = (await import(pathToFileURL(join(sharedDir, 'child.mjs')).href)) as {
        bootChild(): unknown;
      };

      let hostBuf: unknown;
      let childBuf: unknown;
      try {
        hostBuf = sharedHost.installHost();
        childBuf = sharedChild.bootChild();
      } finally {
        (globalThis as { Buffer?: unknown }).Buffer = saved;
      }
      expect(childBuf).toBe(hostBuf);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('ts-lsp worker bootstrap keeps the package endpoint in production bundles', () => {
  it('imports and calls the package worker boot explicitly', () => {
    // residual source pin: emitted-bundle shape (explicit binding + call so the
    // worker chunk keeps the endpoint) on a worker-only entry that boots the
    // LS at import — unobservable from node; browser-unit/prod lane material.
    const src = read('ts-lsp-worker-entry.ts');
    expect(src).toMatch(
      /import\s+\{\s*bootTsLanguageServiceWorker\s*\}\s+from\s+['"]@riftydev\/ts-language-service\/worker\/entry['"]/,
    );
    expect(src).toMatch(/\bbootTsLanguageServiceWorker\(\)/);
    expect(src).not.toMatch(/\bvoid\s+bootTsLanguageServiceWorker\b/);
  });
});
