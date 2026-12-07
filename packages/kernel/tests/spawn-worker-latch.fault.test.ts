/**
 * #614 / ADR-0548: a realm that ever created a Worker must not block in `exit()`: a termination
 * notice from that Worker (terminated, reaped or self-closed) may still be queued, and a blocked
 * parent that is then terminated drops it and keeps the thread. The latch is one-way (no signal says
 * a notice arrived) and realm-wide: production loads the kernel twice per Node realm — the node-entry
 * bundle spawns through its own copy, while `process` (built by the kernel bundle) reads the latch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KERNEL_SPAWNED_WORKER_KEY, hasSpawnedWorker } from '../src/shared-globals.ts';
import type { WorkerLike } from '../src/spawn-worker.ts';

class StubWorker implements WorkerLike {
  postMessage(): void {}
  terminate(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}

const spec = {
  entry: { kind: 'source' as const, code: 'void 0;', sourceUrl: '/tmp/c.js' },
  argv: ['rifty', '/tmp/c.js'],
  env: {},
  cwd: '/workspace',
};

describe('spawnKernelWorker: spawned-Worker latch (blocking exit() gate)', () => {
  let created = 0;
  let other: typeof import('../src/spawn-worker.ts');
  beforeEach(async () => {
    // A second kernel module graph in this realm (the node-entry bundle's copy) does the spawning.
    vi.resetModules();
    other = await import('../src/spawn-worker.ts');
    other.setKernelWorkerUrl('https://example.invalid/kernel-worker.js');
    other.setWorkerFactoryForTests(() => {
      created += 1;
      return new StubWorker();
    });
  });
  afterEach(() => {
    other.clearWorkerFactoryForTests();
    other.clearKernelWorkerUrl();
    other.clearKernelDispatcher();
  });

  it('is clear until another bundle copy creates a Worker, then set for good', () => {
    expect(hasSpawnedWorker()).toBe(false);
    const child = other.spawnKernelWorker(spec, { pid: 10, ppid: 1 });
    expect(created).toBe(1);
    expect(hasSpawnedWorker()).toBe(true);

    // One-way: releasing or terminating it, and an attempt to clear the key, leave it set.
    child.release();
    child.terminate();
    expect(Reflect.deleteProperty(globalThis, KERNEL_SPAWNED_WORKER_KEY)).toBe(false);
    expect(hasSpawnedWorker()).toBe(true);
  });
});
