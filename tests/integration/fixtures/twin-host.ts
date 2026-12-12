import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import {
  clearKernelDispatcher,
  getKernelDispatcher,
  globalProcessManager,
} from '../../../packages/kernel/src/index.ts';
import { installProcessFederation } from '../../../packages/kernel/src/process-manager.ts';
import {
  clearKernelWorkerUrl,
  clearWorkerFactoryForTests,
  setKernelWorkerUrl,
  setWorkerFactoryForTests,
} from '../../../packages/kernel/src/spawn-worker.ts';
import { buildNodeEntryWorkerEntry } from '../../../packages/runtime-js/src/builtins/node-entry-url.ts';
import { installRuntimeJsFsHandlers } from '../../../packages/runtime-js/src/index.ts';
import type { MemoryFsSync } from '../../../packages/vfs/src/internal/index.ts';
import { KERNEL_BUNDLE_OPTIONS } from '../../../tools/node-parity-runner/src/kernel-worker-bundle.ts';
import { nodeWorker } from './twin-worker-adapter.ts';

export async function twinHost() {
  const base = realpathSync(tmpdir());
  const scratch = mkdtempSync(join(base, 'rifty-twin-worker-'));
  const outfile = join(scratch, 'worker.mjs');
  const url = pathToFileURL(outfile);
  const close = () => {
    clearWorkerFactoryForTests();
    clearKernelWorkerUrl();
    clearKernelDispatcher();
    if (dirname(scratch) === base && realpathSync(scratch) === scratch) {
      rmSync(scratch, { recursive: true, force: true });
    }
  };
  try {
    await build({
      ...KERNEL_BUNDLE_OPTIONS,
      sourcemap: false,
      outfile,
      entryPoints: [fileURLToPath(new URL('./twin-worker.ts', import.meta.url))],
    });
  } catch (error) {
    close();
    throw error;
  }
  setKernelWorkerUrl(url);
  setWorkerFactoryForTests(() => nodeWorker(url));
  return {
    close,
    async run(vfs: MemoryFsSync, path: string, bin = false, args: string[] = []) {
      clearKernelDispatcher();
      installRuntimeJsFsHandlers(getKernelDispatcher(), () => vfs);
      installProcessFederation(globalProcessManager);
      const entry = buildNodeEntryWorkerEntry(
        url.href,
        { RIFTY_KERNEL_WORKER_URL: url.href },
        { kind: 'program', bin, remoteFs: false, nodeServe: false },
      );
      const handle = globalProcessManager.spawnWorker('node', {
        argv: ['node', path, ...args],
        cwd: '/project',
        env: { HOME: '/project' },
        entry,
        federated: true,
      });
      const stdout: Uint8Array[] = [];
      const stderr: Uint8Array[] = [];
      handle.stdout().on('data', (c: Uint8Array) => stdout.push(c));
      handle.stderr().on('data', (c: Uint8Array) => stderr.push(c));
      const code = await new Promise<number | null>((resolve, reject) => {
        const timeout = setTimeout(() => {
          handle.kill('SIGKILL');
          reject(new Error('twin worker timeout'));
        }, 45000);
        handle.once('exit', (status: number | null) => {
          clearTimeout(timeout);
          resolve(status);
        });
      });
      return {
        code,
        stdout: Buffer.concat(stdout).toString().trim(),
        stderr: Buffer.concat(stderr).toString().trim(),
      };
    },
  };
}
