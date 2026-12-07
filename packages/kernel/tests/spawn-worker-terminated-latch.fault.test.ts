/**
 * #614 / ADR-0548: a realm that called `terminate()` on a Worker it spawned must not block in
 * `exit()` (Chromium may still hold the child's termination notice; a blocked parent that is then
 * terminated drops it and keeps the thread). The latch is one-way: no signal says the notice arrived.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type WorkerLike,
  clearKernelDispatcher,
  clearKernelWorkerUrl,
  clearWorkerFactoryForTests,
  hasTerminatedSpawnedWorker,
  setKernelWorkerUrl,
  setWorkerFactoryForTests,
  spawnKernelWorker,
} from '../src/spawn-worker.ts';

class StubWorker implements WorkerLike {
  terminated = 0;
  postMessage(): void {}
  terminate(): void {
    this.terminated += 1;
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

const spawn = (pid: number) =>
  spawnKernelWorker(
    {
      entry: { kind: 'source', code: 'void 0;', sourceUrl: `/tmp/c${pid}.js` },
      argv: ['rifty', `/tmp/c${pid}.js`],
      env: {},
      cwd: '/workspace',
    },
    { pid, ppid: 1 },
  );

describe('spawnKernelWorker: terminated-Worker latch (blocking exit() gate)', () => {
  let workers: StubWorker[];
  beforeEach(() => {
    workers = [];
    setKernelWorkerUrl('https://example.invalid/kernel-worker.js');
    setWorkerFactoryForTests(() => {
      const worker = new StubWorker();
      workers.push(worker);
      return worker;
    });
  });
  afterEach(() => {
    clearWorkerFactoryForTests();
    clearKernelWorkerUrl();
    clearKernelDispatcher();
  });

  it('stays clear on spawn and release(), latches on the first terminate(), never clears', () => {
    expect(hasTerminatedSpawnedWorker()).toBe(false);
    const released = spawn(10);
    const live = spawn(11);
    released.release();
    expect(workers[0]?.terminated).toBe(0);
    expect(hasTerminatedSpawnedWorker()).toBe(false);

    const terminated = spawn(12);
    terminated.terminate();
    expect(workers[2]?.terminated).toBe(1);
    expect(hasTerminatedSpawnedWorker()).toBe(true);

    // Idempotent terminate, a later release, later spawns: one-way.
    terminated.terminate();
    live.release();
    spawn(13).release();
    expect(hasTerminatedSpawnedWorker()).toBe(true);
  });
});
