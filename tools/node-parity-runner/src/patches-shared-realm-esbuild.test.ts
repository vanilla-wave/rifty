import type { ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { BroadcastChannel } from 'node:worker_threads';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { kernelWorkerBundle } from './kernel-worker-bundle.ts';
import { runInRifty } from './run-in-rifty.ts';
import { buildTsTransform } from './ts-esm-transform.ts';

const require = createRequire(import.meta.url);
const childProcess = require('node:child_process') as typeof import('node:child_process');
const esbuild = require('esbuild') as typeof import('esbuild');

const TEST_TIMEOUT_MS = 30_000;

let esbuildChild: ChildProcess | undefined;

/**
 * Start the runner's real esbuild long-lived service via `kernelWorkerBundle()` and return the
 * spawned `esbuild --service=... --ping` child process for passive stdout observation.
 */
async function startRunnerEsbuildService(): Promise<ChildProcess> {
  if (esbuildChild !== undefined && esbuildChild.exitCode === null) return esbuildChild;
  const realSpawn = childProcess.spawn;
  const spawnSpy = vi.spyOn(childProcess, 'spawn').mockImplementation((...args) => {
    const child = Reflect.apply(realSpawn, childProcess, args) as ChildProcess;
    const spawnArgs = Array.isArray(args[1]) ? args[1] : [];
    if (spawnArgs.some((arg) => String(arg).startsWith('--service='))) {
      esbuildChild = child;
    }
    return child;
  });
  try {
    await kernelWorkerBundle();
  } finally {
    spawnSpy.mockRestore();
  }
  if (esbuildChild === undefined || esbuildChild.stdout === null) {
    throw new Error('kernelWorkerBundle() did not start the esbuild --service child');
  }
  return esbuildChild;
}

/**
 * Run a `patchesSharedRealm` case that holds an intrinsic patch open across at least one real
 * incoming packet on the runner's live esbuild service stdout, releasing only once that packet is
 * observed. No sleep-and-hope: the event is the packet itself.
 */
async function runAcrossEsbuildPing(
  child: ChildProcess,
  patchSetupJs: string,
  patchRestoreJs: string,
  extra: { readonly kind?: 'cjs' | 'ts-esm'; readonly opfsStore?: true } = {},
): Promise<{ readonly stdout: string; readonly packetsObserved: number }> {
  const stdout = child.stdout;
  if (stdout === null) throw new Error('esbuild service stdout is null');
  const channelName = `rifty-esbuild-ping-${process.pid}-${Date.now()}-${Math.random()}`;
  const channel = new BroadcastChannel(channelName);
  let patchActive = false;
  let packetsObserved = 0;

  // Prepend so the test observes the packet and queues an async 'release' while esbuild's own
  // `readFromStdout` listener still runs synchronously in the same emit inside the patched window.
  const onStdoutData = (): void => {
    if (!patchActive) return;
    packetsObserved += 1;
    patchActive = false;
    channel.postMessage('release');
  };
  stdout.prependListener('data', onStdoutData);
  channel.onmessage = (event): void => {
    if (event.data === 'patched') patchActive = true;
  };

  try {
    const out = await runInRifty(
      {
        ...(extra.kind === undefined ? {} : { kind: extra.kind }),
        patchesSharedRealm: true,
        drainCapMs: 10_000,
        // Function field carried by ParityCase: disposable Worker must strip it before cloning.
        nodeDeclared: (s) => s,
        code: `
          const ch = new BroadcastChannel(${JSON.stringify(channelName)});
          // Warm Node's lazy MessageEvent/undici init before patching globalThis.Uint8Array,
          // so the test's own BroadcastChannel sync boundary does not trigger it mid-patch.
          void new MessageEvent('warm');
          ${patchSetupJs}
          const keepalive = setInterval(() => {}, 50);
          ch.onmessage = (e) => {
            if (e.data !== 'release') return;
            clearInterval(keepalive);
            ${patchRestoreJs}
            ch.close();
            console.log('survived');
          };
          ch.postMessage('patched');
        `,
      },
      extra.opfsStore ? { opfsStore: true } : {},
    );
    return { stdout: out, packetsObserved };
  } finally {
    stdout.off('data', onStdoutData);
    channel.close();
  }
}

describe('patchesSharedRealm isolation from host esbuild service (#724)', () => {
  afterAll(async () => {
    await esbuild.stop();
  });

  it(
    'forwards the selected store into the disposable Worker',
    async () => {
      // Only OPFS reserves Chromium's swap-file suffix.
      const probe = {
        patchesSharedRealm: true,
        code: `
          const fs = require('node:fs');
          try {
            fs.writeFileSync('probe.crswap', 'ok');
            console.log(fs.readFileSync('probe.crswap', 'utf8'));
          } catch (error) {
            console.log(error.code);
          }
        `,
      } as const;
      await expect(runInRifty(probe)).resolves.toBe('ok\n');
      await expect(runInRifty(probe, { opfsStore: true })).resolves.toBe('EINVAL\n');
    },
    TEST_TIMEOUT_MS,
  );

  it('buildTsTransform does not start an in-realm esbuild --ping service', async () => {
    const realSpawn = childProcess.spawn;
    let spawnedService = false;
    const spawnSpy = vi.spyOn(childProcess, 'spawn').mockImplementation((...args) => {
      const spawnArgs = Array.isArray(args[1]) ? args[1] : [];
      if (spawnArgs.some((arg) => String(arg).startsWith('--service='))) {
        spawnedService = true;
      }
      return Reflect.apply(realSpawn, childProcess, args) as ChildProcess;
    });
    try {
      const transform = buildTsTransform();
      const code = await transform({
        source: 'export const x: number = 1;',
        id: '/work/main.ts',
        loader: 'ts',
        workspace: '/work',
      });
      expect(code).toContain('const x = 1;');
      expect(spawnedService).toBe(false);
    } finally {
      spawnSpy.mockRestore();
      // Reset if unfixed `transform` started an in-realm service before subsequent tests.
      if (spawnedService) await esbuild.stop();
    }
  });

  it(
    'keeps the runner esbuild service decoding pings while %TypedArray%.prototype.subarray is patched',
    async () => {
      const child = await startRunnerEsbuildService();
      const result = await runAcrossEsbuildPing(
        child,
        `
          const TA = Object.getPrototypeOf(Uint8Array.prototype);
          const origSubarray = Object.getOwnPropertyDescriptor(TA, 'subarray');
          Object.defineProperty(TA, 'subarray', {
            configurable: true,
            writable: true,
            value: function () { return this; },
          });
        `,
        `if (origSubarray) Object.defineProperty(TA, 'subarray', origSubarray);`,
      );
      expect(result.packetsObserved).toBeGreaterThanOrEqual(1);
      expect(result.stdout).toBe('survived\n');
      expect(child.exitCode).toBeNull();
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'keeps the runner esbuild service alive while globalThis.Uint8Array is replaced',
    async () => {
      const child = await startRunnerEsbuildService();
      const result = await runAcrossEsbuildPing(
        child,
        `
          const origU8 = Object.getOwnPropertyDescriptor(globalThis, 'Uint8Array');
          Object.defineProperty(globalThis, 'Uint8Array', {
            configurable: true,
            writable: true,
            value: function () { throw new Error('guest Uint8Array called'); },
          });
        `,
        `if (origU8) Object.defineProperty(globalThis, 'Uint8Array', origU8);`,
        { opfsStore: true },
      );
      expect(result.packetsObserved).toBeGreaterThanOrEqual(1);
      expect(result.stdout).toBe('survived\n');
      expect(child.exitCode).toBeNull();
      // Confirm the existing host esbuild service still handles requests after the ping.
      const transformed = await esbuild.transform('const x: number = 1;', { loader: 'ts' });
      expect(transformed.code).toContain('const x = 1;');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'does not spawn an in-realm esbuild --ping service for a ts-esm patchesSharedRealm case',
    async () => {
      const child = await startRunnerEsbuildService();
      const result = await runAcrossEsbuildPing(
        child,
        `
          const marker: string = 'typed';
          const TA = Object.getPrototypeOf(Uint8Array.prototype);
          const origSubarray = Object.getOwnPropertyDescriptor(TA, 'subarray');
          Object.defineProperty(TA, 'subarray', {
            configurable: true,
            writable: true,
            value: function () { return this; },
          });
          void marker;
        `,
        `if (origSubarray) Object.defineProperty(TA, 'subarray', origSubarray);`,
        { kind: 'ts-esm' },
      );
      expect(result.packetsObserved).toBeGreaterThanOrEqual(1);
      expect(result.stdout).toBe('survived\n');
      expect(child.exitCode).toBeNull();
    },
    TEST_TIMEOUT_MS,
  );
});
