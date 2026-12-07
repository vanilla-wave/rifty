/**
 * #614 / ADR-0548: a kernel child's explicit `exit()` parks in `awaitTermination` (nothing queued
 * runs after it) only while its realm has never created a Worker; once one was created it unwinds,
 * since a blocked realm the kernel then terminates may drop that Worker's queued termination notice
 * and keep its thread. The rows run in file order: the latch is one-way for the realm.
 */
import type { KernelProcessSpec } from '@riftydev/kernel';
import {
  clearKernelDispatcher,
  hasSpawnedWorker,
  setKernelWorkerUrl,
  spawnKernelWorker,
} from '@riftydev/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetKeepalive } from '../internal/event-loop-keepalive.ts';
import { installNodeProcessShim } from '../ipc/install-process.ts';

const originalProcess = (globalThis as { process?: unknown }).process;

afterEach(() => {
  resetKeepalive();
  vi.unstubAllGlobals();
  clearKernelDispatcher();
  Object.defineProperty(globalThis, 'process', {
    value: originalProcess,
    writable: true,
    configurable: true,
  });
});

/** Stands in for `awaitTermination` (`never`): the Worker's terminate() is what really ends it. */
class Parked extends Error {}

function kernelChild(): {
  readonly process: ReturnType<typeof installNodeProcessShim>;
  readonly frames: unknown[];
  readonly parks: () => number;
} {
  const ipc = new MessageChannel();
  const frames: unknown[] = [];
  ipc.port2.onmessage = (event) => frames.push(event.data);
  ipc.port2.start();
  let parks = 0;
  const spec: KernelProcessSpec = {
    pid: 2,
    ppid: 1,
    argv: ['node', '/entry.js'],
    env: {},
    cwd: '/workspace',
    stdio: {
      stdout: { write: () => {} },
      stderr: { write: () => {} },
      stdin: new MessageChannel().port1,
      ipc: ipc.port1,
    },
    awaitTermination: () => {
      parks += 1;
      throw new Parked();
    },
  };
  return { process: installNodeProcessShim(spec), frames, parks: () => parks };
}

/** The browser's Worker constructor (absent in Node): the kernel's real spawn path creates it. */
class AbsentBrowserWorker {
  postMessage(): void {}
  terminate(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

describe('kernel child exit(): park only in a realm that never created a Worker', () => {
  it('no Worker created: exit() requests its code, then parks', async () => {
    expect(hasSpawnedWorker()).toBe(false);
    const { process, frames, parks } = kernelChild();

    expect(() => process.exit(3)).toThrow(Parked);
    await tick();

    expect(parks()).toBe(1);
    expect(frames).toEqual([{ kind: 'control:self-exit', code: 3 }]);
  });

  it('a Worker was created: exit() requests its code and unwinds, never parks', async () => {
    vi.stubGlobal('Worker', AbsentBrowserWorker);
    setKernelWorkerUrl('https://example.invalid/kernel-worker.js');
    spawnKernelWorker(
      {
        entry: { kind: 'source', code: 'void 0;', sourceUrl: '/tmp/c.js' },
        argv: ['rifty', '/tmp/c.js'],
        env: {},
        cwd: '/workspace',
      },
      { pid: 10, ppid: 2 },
    ).terminate();
    expect(hasSpawnedWorker()).toBe(true);
    const { process, frames, parks } = kernelChild();

    expect(() => process.exit(4)).toThrow(
      expect.objectContaining({ code: 'RIFTY_PROCESS_EXIT', exitCode: 4 }),
    );
    await tick();

    expect(parks()).toBe(0);
    expect(frames).toEqual([{ kind: 'control:self-exit', code: 4 }]);
  });
});
