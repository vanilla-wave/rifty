import type { NodeFileProgram } from './node-file-programs.ts';

// A thread that synchronously waits on its own `worker_threads` Worker (sync-over-Worker pattern).
// Node: the Worker runs on its own thread and wakes the waiter. rifty COI: the Worker realm is nested
// in the waiting realm, which must run to start it and serves its sync fs — the waiter is never woken
// (backlog runtime-js/worker-threads-prompt-start-atomics-wait). Both rifty pins are fixed by order,
// not by the bound: row 1 waits in the task that constructs the Worker (its start is deferred to a
// later task); rows 2–3 start their work only after the creator has entered the task that waits.
// The guest's own bound keeps the rows finite. It binds Node's lines (Worker notifies ≈ 75 ms after
// `new Worker`, Node 24, 2026-12-07) and a future `node` pin for rifty.
const WAIT_MS = 5_000;

const WAKE = `const { parentPort } = require('node:worker_threads');
parentPort.once('message', (buffer) => {
  const cell = new Int32Array(buffer);
  Atomics.store(cell, 0, 1);
  Atomics.notify(cell, 0);
});
`;

const WAIT_ON_STARTING_WORKER = `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const cell = new Int32Array(new SharedArrayBuffer(4));
new Worker(path.join(__dirname, 'wake.js')).postMessage(cell.buffer);
Atomics.wait(cell, 0, 0, ${String(WAIT_MS)});
console.log('woken=' + (Atomics.load(cell, 0) === 1));
process.exit(0);
`;

// cell[0] = result, cell[1] = "creator is in its waiting task". The Worker does `work` only after
// cell[1] is set, so `work` needs no further task of the creator realm, whatever the task order.
// No flag within the bound (the creator never got 'up') → 4: a loud mismatch, never Node's 2.
const wakeAfterCreatorWaits = (
  work: string,
): string => `const { parentPort } = require('node:worker_threads');
parentPort.once('message', (buffer) => {
  const cell = new Int32Array(buffer);
  parentPort.postMessage('up');
  if (Atomics.wait(cell, 1, 0, ${String(WAIT_MS)}) === 'timed-out') {
    Atomics.store(cell, 0, 4);
    Atomics.notify(cell, 0);
    return;
  }
${work}
  Atomics.store(cell, 0, done ? 2 : 3);
  Atomics.notify(cell, 0);
});
`;

const READ_THEN_WAKE = wakeAfterCreatorWaits(
  `  const done = require('node:fs').readFileSync(__filename).length > 0;`,
);

// Control for the row above: same order, no fs.
const COMPUTE_THEN_WAKE = wakeAfterCreatorWaits(`  let sum = 0;
  for (let i = 0; i < 1_000_000; i++) sum += i;
  const done = sum > 0;`);

const waitWhileWorkerRuns = (
  script: string,
): string => `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const cell = new Int32Array(new SharedArrayBuffer(8));
const worker = new Worker(path.join(__dirname, '${script}'));
worker.postMessage(cell.buffer);
worker.once('message', () => {
  Atomics.store(cell, 1, 1);
  Atomics.notify(cell, 1);
  Atomics.wait(cell, 0, 0, ${String(WAIT_MS)});
  console.log('value=' + Atomics.load(cell, 0));
  process.exit(0);
});
`;

export const workerSyncWaitPrograms: readonly NodeFileProgram[] = [
  {
    // The waiter blocks in the task that starts the Worker.
    name: 'worker-threads-wait-on-starting-worker',
    files: { 'main.js': WAIT_ON_STARTING_WORKER, 'wake.js': WAKE },
    argv: ['main.js'],
    nodeStdout: 'woken=true\n',
  },
  {
    // The Worker is up; it reads a file while its creator waits for the result.
    name: 'worker-threads-wait-while-worker-reads',
    files: { 'main.js': waitWhileWorkerRuns('read-wake.js'), 'read-wake.js': READ_THEN_WAKE },
    argv: ['main.js'],
    nodeStdout: 'value=2\n',
  },
  {
    // Control: the same, without fs.
    name: 'worker-threads-wait-while-worker-computes',
    files: {
      'main.js': waitWhileWorkerRuns('compute-wake.js'),
      'compute-wake.js': COMPUTE_THEN_WAKE,
    },
    argv: ['main.js'],
    nodeStdout: 'value=2\n',
  },
];
