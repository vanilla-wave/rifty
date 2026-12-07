import { fileURLToPath } from 'node:url';
import type { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  REAL_WORKER_TEST_TIMEOUT_MS,
  readInt32Cells,
  runRealWorkerLifecycle,
} from './real-worker-lifecycle.ts';

const holdPath = fileURLToPath(new URL('./fixtures/worker-hold.cjs', import.meta.url));

// ES2024 `Atomics.waitAsync`; the workspace lib is ES2023.
const { waitAsync } = Atomics as unknown as {
  waitAsync(
    cells: Int32Array,
    index: number,
    value: number,
  ): { async: false } | { async: true; value: Promise<unknown> };
};

/** Resolves once the Worker holding `hold` has reached its hold point (cell 1). */
async function reachedHold(hold: SharedArrayBuffer): Promise<void> {
  const cells = new Int32Array(hold);
  while (Atomics.load(cells, 1) === 0) {
    const wait = waitAsync(cells, 1, 0);
    if (wait.async) await wait.value;
  }
}

/** Runs `execute` until it settles, then moves the lifecycle past its operation deadline. */
async function deadlineReport(
  execute: Parameters<typeof runRealWorkerLifecycle>[0],
  arrived: () => Promise<void>,
): Promise<string> {
  vi.useFakeTimers();
  const lifecycle = runRealWorkerLifecycle(execute).then(
    () => 'lifecycle resolved',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  await arrived();
  await vi.advanceTimersByTimeAsync(25_000);
  return lifecycle;
}

/**
 * Worker program that runs `body` only once the parent, having seen 'online', says so
 * (`goOnOnline`). Node posts 'online' on the Worker's internal port and user messages on its
 * public port (`lib/internal/main/worker_thread.js`): nothing orders the two in the parent.
 */
function afterOnline(body: string): string {
  return `require('node:worker_threads').parentPort.once('message', () => { ${body} });`;
}

/** The parent's half of `afterOnline`: its listener runs after the lifecycle's own 'online'. */
function goOnOnline(worker: Worker): Worker {
  worker.once('online', () => worker.postMessage('go'));
  return worker;
}

function waitForMessage(worker: Worker): Promise<unknown> {
  return new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => {
      reject(new Error(`real Worker exited with code ${code} before message`));
    });
  });
}

describe('real Worker lifecycle owner', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it(
    'requires a clean physical exit after the observed result',
    async () => {
      await runRealWorkerLifecycle(async (scope) => {
        const worker = scope.spawn(
          `const { parentPort } = require('node:worker_threads'); parentPort.postMessage('ok');`,
          { eval: true },
        );
        await expect(waitForMessage(worker)).resolves.toBe('ok');
      });
    },
    REAL_WORKER_TEST_TIMEOUT_MS,
  );

  it(
    'rejects a fatal Worker error that follows an observed result',
    async () => {
      await expect(
        runRealWorkerLifecycle(async (scope) => {
          const worker = scope.spawn(
            `const { parentPort } = require('node:worker_threads'); parentPort.postMessage('ok'); setImmediate(() => { throw new Error('fatal after reply'); });`,
            { eval: true },
          );
          await expect(waitForMessage(worker)).resolves.toBe('ok');
        }),
      ).rejects.toThrow('fatal after reply');
    },
    REAL_WORKER_TEST_TIMEOUT_MS,
  );

  it(
    'names the failing Worker in its fatal error, a non-Error throw by its value (#628 review)',
    async () => {
      await expect(
        runRealWorkerLifecycle(async (scope) => {
          scope.spawn('void 0', { eval: true });
          scope.spawn(`setImmediate(() => { throw 'plain'; });`, { eval: true });
          await new Promise<never>(() => undefined);
        }),
      ).rejects.toThrow(/^worker#2 thread \d+ failed: plain$/);
      await expect(
        runRealWorkerLifecycle(async (scope) => {
          scope.spawn('process.exit(3)', { eval: true });
          await new Promise<never>(() => undefined);
        }),
      ).rejects.toThrow(/^worker#1 thread \d+ exited with code 3$/);
    },
    REAL_WORKER_TEST_TIMEOUT_MS,
  );

  it(
    'terminates an earlier Worker when a later constructor throws',
    async () => {
      let first: Worker | undefined;
      await expect(
        runRealWorkerLifecycle(async (scope) => {
          const waitSab = new SharedArrayBuffer(4);
          first = scope.spawn(
            `const { workerData } = require('node:worker_threads'); Atomics.wait(new Int32Array(workerData), 0, 0);`,
            { eval: true, workerData: waitSab },
          );
          scope.spawn('void 0', { eval: true, workerData: () => undefined });
        }),
      ).rejects.toThrow();
      expect(first?.threadId).toBe(-1);
    },
    REAL_WORKER_TEST_TIMEOUT_MS,
  );

  it(
    'cuts off an operation early enough to reserve bounded cleanup time',
    async () => {
      vi.useFakeTimers();
      const lifecycle = runRealWorkerLifecycle(() => new Promise<never>(() => undefined));
      const rejection = expect(lifecycle).rejects.toThrow(
        'real Worker operation exceeded its 30000ms lifecycle',
      );
      await vi.advanceTimersByTimeAsync(25_000);
      await rejection;
    },
    REAL_WORKER_TEST_TIMEOUT_MS,
  );

  it(
    'rejects a late spawn after the operation deadline closes admission',
    async () => {
      vi.useFakeTimers();
      let resume: (() => void) | undefined;
      let lateSpawnError: Error | undefined;
      const operationGate = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const lifecycle = runRealWorkerLifecycle(async (scope) => {
        await operationGate;
        try {
          scope.spawn('void 0', { eval: true });
        } catch (error) {
          lateSpawnError = error instanceof Error ? error : new Error(String(error));
        }
      });
      const rejection = expect(lifecycle).rejects.toThrow(
        'real Worker operation exceeded its 30000ms lifecycle',
      );
      await vi.advanceTimersByTimeAsync(25_000);
      await rejection;
      resume?.();
      await Promise.resolve();
      expect(lateSpawnError?.message).toBe('real Worker lifecycle is closed to new spawns');
    },
    REAL_WORKER_TEST_TIMEOUT_MS,
  );

  describe('a deadline names what each Worker reported (#624)', () => {
    it(
      'a Worker held before it came online is named NOT ONLINE beside one that exited',
      async () => {
        const hold = new SharedArrayBuffer(8);
        const message = await deadlineReport(
          async (scope) => {
            scope.watch('hold', () => readInt32Cells(hold, ['released', 'reached']));
            const first = goOnOnline(
              scope.spawn(
                afterOnline(
                  `require('node:worker_threads').parentPort.postMessage({ type: 'ready' });`,
                ),
                { eval: true },
              ),
            );
            await new Promise<void>((resolve) => first.once('exit', () => resolve()));
            scope.spawn('void 0', {
              eval: true,
              workerData: { hold },
              execArgv: ['--require', holdPath],
            });
            await new Promise<never>(() => undefined);
          },
          async () => {
            await reachedHold(hold);
          },
        );
        expect(message).toMatch(/^real Worker operation exceeded its 30000ms lifecycle\n/);
        expect(message).toMatch(
          /worker#1 thread \d+: exited — spawned@\d+ms online@\d+ms message:ready@\d+ms exit\(0\)@\d+ms\n/,
        );
        expect(message).toMatch(
          /worker#2 thread \d+: NOT ONLINE \(thread start or bootstrap never reported 'online'\) — spawned@\d+ms\n/,
        );
        expect(message).toContain('hold = released=0 reached=1');
        expect(message).toMatch(/parent event-loop delay: max \d+\.\dms p99 \d+\.\dms$/);
      },
      REAL_WORKER_TEST_TIMEOUT_MS,
    );

    it(
      'a Worker that came online but never reported is named online, NOT EXITED, with no message',
      async () => {
        const hold = new SharedArrayBuffer(8);
        const message = await deadlineReport(
          async (scope) => {
            scope.spawn(holdPath, { workerData: { hold } });
            await new Promise<never>(() => undefined);
          },
          () => reachedHold(hold),
        );
        expect(message).toMatch(
          /worker#1 thread \d+: online, NOT EXITED — spawned@\d+ms online@\d+ms\n/,
        );
      },
      REAL_WORKER_TEST_TIMEOUT_MS,
    );

    it(
      'a Worker that reported its result but never exited is named online, NOT EXITED after its messages',
      async () => {
        const hold = new SharedArrayBuffer(8);
        let returned: (() => void) | undefined;
        const executeReturned = new Promise<void>((resolve) => {
          returned = resolve;
        });
        const message = await deadlineReport(
          async (scope) => {
            const worker = goOnOnline(
              scope.spawn(
                afterOnline(`const { parentPort } = require('node:worker_threads');
                  parentPort.postMessage({ type: 'ready' });
                  parentPort.postMessage({ type: 'done' });
                  require(${JSON.stringify(holdPath)});`),
                { eval: true, workerData: { hold } },
              ),
            );
            await new Promise<void>((resolve) => {
              worker.on('message', (m: { type: string }) => {
                if (m.type === 'done') resolve();
              });
            });
            returned?.();
          },
          async () => {
            await executeReturned;
            await reachedHold(hold);
          },
        );
        expect(message).toMatch(
          /worker#1 thread \d+: online, NOT EXITED — spawned@\d+ms online@\d+ms message:ready@\d+ms message:done@\d+ms\n/,
        );
      },
      REAL_WORKER_TEST_TIMEOUT_MS,
    );

    it(
      'a chatty Worker keeps spawned and its latest 32 events, the rest counted (#628 review)',
      async () => {
        const hold = new SharedArrayBuffer(8);
        let sent: (() => void) | undefined;
        const allSent = new Promise<void>((resolve) => {
          sent = resolve;
        });
        const message = await deadlineReport(
          async (scope) => {
            const worker = goOnOnline(
              scope.spawn(
                afterOnline(`const { parentPort } = require('node:worker_threads');
                  for (let i = 0; i < 100; i++) parentPort.postMessage({ type: 'tick' });
                  parentPort.postMessage({ type: 'last' });
                  require(${JSON.stringify(holdPath)});`),
                { eval: true, workerData: { hold } },
              ),
            );
            worker.on('message', (m: { type: string }) => {
              if (m.type === 'last') sent?.();
            });
            await new Promise<never>(() => undefined);
          },
          async () => {
            await allSent;
            await reachedHold(hold);
          },
        );
        // online + 101 messages = 102 events after spawned; 32 kept
        expect(message).toMatch(
          /worker#1 thread \d+: online, NOT EXITED — spawned@\d+ms \(70 earlier dropped\)( message:tick@\d+ms){31} message:last@\d+ms\n/,
        );
      },
      REAL_WORKER_TEST_TIMEOUT_MS,
    );

    it(
      'a message that overtook online is reported in arrival order (#640)',
      async () => {
        const hold = new SharedArrayBuffer(8);
        let exited: (() => void) | undefined;
        const workerExited = new Promise<void>((resolve) => {
          exited = resolve;
        });
        const message = await deadlineReport(
          async (scope) => {
            // the preload posts, then holds the bootstrap before it reports 'online'
            const worker = scope.spawn('void 0', {
              eval: true,
              workerData: { hold, announce: true },
              execArgv: ['--require', holdPath],
            });
            worker.on('message', () => {
              const cells = new Int32Array(hold);
              Atomics.store(cells, 0, 1);
              Atomics.notify(cells, 0);
            });
            worker.once('exit', () => exited?.());
            await new Promise<never>(() => undefined);
          },
          () => workerExited,
        );
        expect(message).toMatch(
          /worker#1 thread \d+: exited — spawned@\d+ms message:held@\d+ms online@\d+ms exit\(0\)@\d+ms\n/,
        );
      },
      REAL_WORKER_TEST_TIMEOUT_MS,
    );
  });
});
