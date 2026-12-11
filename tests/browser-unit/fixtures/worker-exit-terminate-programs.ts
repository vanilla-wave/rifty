import type { NodeFileProgram } from './node-file-programs.ts';

// A process ends its Worker in an `'exit'` listener (rolldown's WASI binding ≥ 1.3.4 at every
// `vite build` exit), then wakes the Worker, which tries to write a file, print and post. Node: the
// Worker does none of it, and the creator sees no Worker `'exit'` and no settled `terminate()`
// before it is gone. rifty leaves such a Worker to its realm's end (ADR-0548 Correction
// 2026-12-09): these rows show it acts on nothing through rifty's channels meanwhile (its
// `SharedArrayBuffer` writes and browser APIs are not cut: compat process.md). The Worker's
// `'exit'`, and `terminate()`'s settling on it, come from the thread's end, a task of the owner's
// loop that none is delivered once its process is ending (`worker_threads.ts` `admitTask`): stdout
// Node's on every shape, none racing the realm's end (#754: before, `'exit'` was emitted inside
// `terminate()` and the settled line raced it). `called-off`: the listener throws, so `exit()`
// throws to its caller and the process lives on (Node), and the Worker still ends.
// `uncaught`: stderr is the browser hosts' fatal report (compat process.md «Fatal error stderr»).
const LATE = `const { parentPort, workerData } = require('node:worker_threads');
const flag = new Int32Array(workerData);
parentPort.on('message', () => {});
Atomics.waitAsync(flag, 0, 0).value.then(() => {
  require('node:fs').writeFileSync('late.txt', 'late');
  console.log('thread late');
  parentPort.postMessage('late');
});
parentPort.postMessage('up');
`;

const MAIN = `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const shape = process.argv[2];
const flag = new Int32Array(new SharedArrayBuffer(4));
const worker = new Worker(path.join(__dirname, 'late.js'), { workerData: flag.buffer });
worker.once('message', () => {
  worker.on('message', (message) => console.log('message ' + message));
  worker.on('exit', (code) => console.log('worker exit ' + code));
  process.once('exit', (code) => {
    worker.terminate().then((value) => console.log('terminate settled ' + value));
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
    console.log('exit listener ' + code);
    if (shape === 'called-off') throw new Error('called off');
  });
  if (shape === 'exit') process.exit(3);
  else if (shape === 'natural') worker.unref();
  else if (shape === 'uncaught') setTimeout(() => { throw 'uncaught'; }, 0);
  else {
    try { process.exit(3); } catch (error) { console.log('exit threw ' + error.message); }
    setTimeout(() => console.log('alive, exitCode=' + process.exitCode), 200);
  }
});
`;

// `terminate()` settles a microtask after the end's request, racing the parent's cut: `natural`
// 2/40 runs without it, `uncaught` 2/40 (load 21–26). Node prints neither.
const SETTLED_RACE = {
  line: 'terminate settled 1',
  owner: 'runtime-js/kernel-child-exit-listener-queued-output-lost',
} as const;

const program = (shape: string, nodeStdout: string, racy = false): NodeFileProgram => ({
  name: `worker-threads-terminate-in-exit-listener-${shape}`,
  files: { 'main.js': MAIN, 'late.js': LATE },
  argv: ['main.js', shape],
  witness: 'late.txt',
  nodeStdout,
  ...(racy ? { riftyRace: SETTLED_RACE } : {}),
});

// Node 24.16.0, 21 runs per shape, 2026-12-09: the same lines every run.
export const workerExitTerminatePrograms: readonly NodeFileProgram[] = [
  program('exit', 'exit listener 3\nwitness=absent\n'),
  program('natural', 'exit listener 0\nwitness=absent\n', true),
  program('uncaught', 'exit listener 1\nwitness=absent\n', true),
  program(
    'called-off',
    'exit listener 3\nexit threw called off\nworker exit 1\nterminate settled 1\nalive, exitCode=3\nwitness=absent\n',
  ),
];
