import type { NodeFileProgram } from './node-file-programs.ts';

// A thread that synchronously waits on its own `worker_threads` Worker (synckit-style sync-over-Worker,
// emnapi/napi-rs WASI thread pools). Node: the Worker runs on its own thread and wakes the waiter.
// rifty COI: the Worker realm is nested in the waiting realm, which must run to start it and serves
// its sync fs — the waiter is never woken (backlog runtime-js/worker-threads-prompt-start-atomics-wait).
// The guest's own 5 s bound keeps the row finite; the rifty pin does not depend on it.
// physical: Worker realm boot observed ≈ 0.75 s locally (2026-12-07), margin ≥ 3× on the ×1.45 VM class.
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

const READ_THEN_WAKE = `const { parentPort } = require('node:worker_threads');
const { readFileSync } = require('node:fs');
parentPort.once('message', (buffer) => {
  const cell = new Int32Array(buffer);
  parentPort.postMessage('up');
  const bytes = readFileSync(__filename).length;
  Atomics.store(cell, 0, bytes > 0 ? 2 : 3);
  Atomics.notify(cell, 0);
});
`;

// Control for the row above: same order, no fs — the Worker completes while its creator waits.
const COMPUTE_THEN_WAKE = `const { parentPort } = require('node:worker_threads');
parentPort.once('message', (buffer) => {
  const cell = new Int32Array(buffer);
  parentPort.postMessage('up');
  let sum = 0;
  for (let i = 0; i < 1_000_000; i++) sum += i;
  Atomics.store(cell, 0, sum > 0 ? 2 : 3);
  Atomics.notify(cell, 0);
});
`;

const waitWhileWorkerRuns = (
  script: string,
): string => `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const cell = new Int32Array(new SharedArrayBuffer(4));
const worker = new Worker(path.join(__dirname, '${script}'));
worker.postMessage(cell.buffer);
worker.once('message', () => {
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
