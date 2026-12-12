import { RegistryClient } from '@riftydev/npm-client';
import { createMemoryFs, setSyncMirror } from '@riftydev/vfs/internal';
import { workbenchViteHostAssets as assets } from '../../../apps/playground/src/browser-unit/workbench-vite-host-assets.ts';
import { getKernelDispatcher, globalProcessManager } from '../../../packages/kernel/src/index.ts';
import { installStampSatisfiedForPackageJsonSync } from '../../../packages/workbench/src/glue/install-stamp.ts';
import { installOwnerSyncRuntimeHandlers } from '../../../packages/workbench/src/glue/owner-sync-runtime-handlers.ts';
import { SyncMirrorVfs } from '../../../packages/workbench/src/glue/sync-mirror-vfs.ts';
import { installNodeWorkerRuntimeConfig } from '../../../packages/workbench/src/workers/node-worker-runtime-config.ts';
import { createOwnerChildBinExecutor } from '../../../packages/workbench/src/workers/owner-child-bin-executor.ts';
import {
  createOwnerChildNodeExecutor,
  createOwnerExecSyncRunner,
} from '../../../packages/workbench/src/workers/owner-child-node-executor.ts';
import { createOwnerPackageState } from '../../../packages/workbench/src/workers/owner-package-state.ts';
import { createOwnerVfsAuthorityComposition } from '../../../packages/workbench/src/workers/owner-vfs-authority.ts';

export async function launchDuringInstall(launcher: 'node' | '.bin' | 'execSync') {
  const root = '/project';
  const entry = `${root}/main.cjs`;
  const bin = `${root}/node_modules/.bin/acorn`;
  const { authority, installStampClaims } = createOwnerVfsAuthorityComposition(
    createMemoryFs().fsSync,
    { initialRoots: ['/'] },
  );
  const vfs = new SyncMirrorVfs();
  setSyncMirror(authority, { async: vfs });
  installOwnerSyncRuntimeHandlers(getKernelDispatcher(), () => authority);
  const absolute = (path: string) => new URL(path, location.href).href;
  const node = absolute(assets.workers.node);
  const env = installNodeWorkerRuntimeConfig({
    nodeEntryWorkerUrl: node,
    kernelWorkerUrl: absolute(assets.workers.kernel),
    sqliteWasmUrl: absolute(assets.wasm.sqlite),
  });
  let markBlocked!: () => void;
  const blocked = new Promise<void>((resolve) => {
    markBlocked = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let childrenBeforeExtraction: number | undefined;
  const state = createOwnerPackageState({
    fsSync: authority,
    installStampClaims,
    vfs,
    nodeWorkerRuntimeEnv: env,
    flush: () => authority.flush(),
    log: () => {},
    primeInitialPrefetch: false,
    resolverUrl: () => undefined,
    resolverPin: () => undefined,
    resolverBundleBaseUrl: () => undefined,
    registry: new RegistryClient({
      baseUrl: absolute('/test-registry/'),
      maxRetries: 0,
      fetch: async (url) => {
        if (!url.endsWith('.tgz')) return fetch(url);
        markBlocked();
        await gate;
        const response = await fetch(url);
        // A browser network turn has elapsed. The installer still has no tarball.
        childrenBeforeExtraction = globalProcessManager.list().length;
        return response;
      },
    }),
  });
  const installDeps = { acorn: '8.15.0' };
  const packageJson = JSON.stringify({
    name: 'child-test',
    version: '1.0.0',
    dependencies: installDeps,
  });
  await vfs.mkdir(root, { recursive: true });
  await vfs.writeFile(`${root}/package.json`, packageJson);
  const installing = state.activateAndEnsure({
    cfg: {
      runtime: 'node-cli',
      root,
      entryPath: entry,
      packageName: 'child-test',
      packageVersion: '1.0.0',
      installDeps,
      packageJson,
      seedFiles: {},
    },
    templateId: 'child-test',
    slug: 'scratch',
    fromScratch: true,
  });
  await Promise.race([
    blocked,
    installing.then(() => {
      throw new Error('install skipped tarball');
    }),
  ]);
  await vfs.writeFile(entry, "console.log(require('acorn').version)");
  const requests: string[] = [];
  let committedAtGrant = false;
  const reserve = async (path: string) => {
    requests.push(path);
    const reservation = await state.reserveChildAdmission(path);
    // Observe the grant itself. A slow worker could read newly installed bytes after an early grant.
    committedAtGrant =
      authority.existsSync(bin) &&
      installStampSatisfiedForPackageJsonSync(authority, root, 'scratch', packageJson, 'coi') !==
        null;
    return reservation;
  };
  let out = '';
  const sink = {
    write(chunk: string | Uint8Array) {
      out += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
    },
  };
  const context = { cwd: root, env: {}, stdout: sink, stderr: sink };
  const launch = async () => {
    if (launcher === 'execSync') {
      const run = createOwnerExecSyncRunner(
        node,
        env,
        () => ({ remoteFsRoot: root, publicRoot: root }),
        reserve,
      );
      const result = await run({ entryPath: entry, argv: ['rifty', entry], env: {}, cwd: root });
      sink.write(result.stdout);
      if (result.stderr) sink.write(result.stderr);
      return result.exitCode;
    }
    if (launcher === '.bin')
      return createOwnerChildBinExecutor(node, env, reserve)(
        bin,
        ['--ecma2020', '--compact', 'main.cjs'],
        context,
      );
    return createOwnerChildNodeExecutor(node, env, reserve)(entry, [], context, {
      sid: 'child-test',
      onListening: () => {},
      onExit: () => {},
    });
  };
  const running = launch();
  // All three launchers request admission before their first suspension.
  const queued = requests.slice();
  const earlyChildren = globalProcessManager.list().length;
  release();
  const [, exit] = await Promise.all([installing, running]);
  return {
    queued,
    earlyChildren,
    childrenBeforeExtraction,
    committedAtGrant,
    exit: typeof exit === 'number' ? exit : exit.code,
    out,
  };
}
