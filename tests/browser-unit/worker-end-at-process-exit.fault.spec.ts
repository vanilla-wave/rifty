import { type Page, type Worker, expect, test } from '@playwright/test';
import {
  bootOwner,
  closeOwner,
  execLine,
  execLineOutcome,
  gotoHarness,
  writeOwnerFile,
} from './fixtures.ts';

// A process that ends its idle `worker_threads` Workers in an `'exit'` listener, then ends: on
// `main` Chromium kept its realm's thread (20 of 20, 2026-12-09), because the Workers' termination
// notices were still queued when the realm began shutdown (ADR-0548). Node ends every thread with
// the process. Rolldown's WASI binding ≥ 1.3.4 does this at every `vite build` exit (#565).
const ROUNDS = 3;

const MAIN = `import { Worker } from 'node:worker_threads';
const shape = process.argv[2];
const threads = [];
for (let i = 0; i < 2; i += 1) {
  const thread = new Worker(new URL('./idle.mjs', import.meta.url));
  await new Promise((resolve) => thread.once('message', resolve));
  threads.push(thread);
}
process.once('exit', () => {
  for (const thread of threads) void thread.terminate();
  if (shape === 'called-off') throw new Error('called off');
});
if (shape === 'exit') process.exit(3);
else if (shape === 'natural') for (const thread of threads) thread.unref();
else if (shape === 'uncaught') setTimeout(() => { throw new Error('uncaught'); }, 0);
else if (shape === 'rejection') void Promise.reject(new Error('rejection'));
else if (shape === 'called-off') {
  try { process.exit(3); } catch {}
  setTimeout(() => {}, 100);
} else if (shape === 'in-thread') {
  const mid = new Worker(new URL('./mid.mjs', import.meta.url));
  await new Promise((resolve) => mid.once('exit', resolve));
  for (const thread of threads) thread.unref();
}
`;
const IDLE = `import { parentPort } from 'node:worker_threads';
parentPort.on('message', () => {});
parentPort.postMessage('up');
`;
// A Worker's own process.exit(): its nested Workers ended in its 'exit' listener go with it.
const MID = `import { Worker } from 'node:worker_threads';
const leaves = [];
for (let i = 0; i < 2; i += 1) {
  const leaf = new Worker(new URL('./idle.mjs', import.meta.url));
  await new Promise((resolve) => leaf.once('message', resolve));
  leaves.push(leaf);
}
process.once('exit', () => {
  for (const leaf of leaves) void leaf.terminate();
});
process.exit(0);
`;

// Node 24.16.0: the status of each shape (`called-off` keeps exit()'s 3 after its listener threw).
const SHAPES = {
  exit: 3,
  natural: 0,
  uncaught: 1,
  rejection: 1,
  'called-off': 3,
  'in-thread': 0,
} as const;

function added(page: Page, baseline: readonly Worker[]): number {
  return page.workers().filter((worker) => !baseline.includes(worker)).length;
}

test('Workers a process ends while it exits go with the process, for every way it ends', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId: 'bu-worker-end-at-process-exit',
    template: 'hidden-empty',
    persistence: 'ephemeral',
  });
  try {
    const install = await execLine(page, 'npm install');
    expect(install.exit, install.out).toBe(0);
    await writeOwnerFile(page, '/scratch/main.mjs', MAIN);
    await writeOwnerFile(page, '/scratch/idle.mjs', IDLE);
    await writeOwnerFile(page, '/scratch/mid.mjs', MID);
    const baseline = page.workers();
    for (const [shape, status] of Object.entries(SHAPES)) {
      for (let round = 0; round < ROUNDS; round += 1) {
        const run = await execLineOutcome(page, `node main.mjs ${shape}`);
        expect(run.exitCode, `${shape} ${String(round)}: ${run.out}`).toBe(status);
        // Chromium forcibly ends a busy Worker 2 s after terminate() (measured 2.0–2.1 s here); a
        // kept realm never leaves.
        await expect
          .poll(() => added(page, baseline), {
            message: `${shape} ${String(round)}: a Worker outlived its process`,
            timeout: 10_000,
          })
          .toBe(0);
      }
    }
  } finally {
    await closeOwner(page);
  }
});
