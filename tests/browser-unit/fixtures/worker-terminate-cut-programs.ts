import type { NodeFileProgram } from './node-file-programs.ts';

// `Worker#terminate()` on a thread that already sent something: Node drains the thread's port at
// its 'exit' (a message, its fatal error, its own exit code all reach the owner). rifty's SIGKILL
// cuts what is still in flight (compat process.md «What a thread sent before `Worker#terminate()`», ⚠️;
// backlog kernel/terminate-cuts-what-the-thread-sent). Pinned both ways: the oracle must still
// print Node's line, rifty its pin — a kernel drain reds them.
const THREAD = `const { parentPort, workerData } = require('node:worker_threads');
const shape = workerData.shape;
const flag = new Int32Array(workerData.flag);
if (shape === 'message') {
  parentPort.on('message', () => {});
  parentPort.postMessage('a');
  parentPort.postMessage('b');
} else {
  parentPort.postMessage('up');
  Atomics.wait(flag, 0, 0);
  if (shape === 'error') throw new Error('boom');
  process.exit(5);
}
`;

// 'error', 'exit-code': the thread acts once woken; the owner then blocks 300 ms (the thread is
// done before `terminate()`), so what it sent is in flight at the call.
const MAIN = `const { Worker } = require('node:worker_threads');
const path = require('node:path');
const shape = process.argv[2];
const flag = new Int32Array(new SharedArrayBuffer(4));
const worker = new Worker(path.join(__dirname, 'thread.js'), { workerData: { shape, flag: flag.buffer } });
worker.on('exit', (code) => console.log('exit ' + code));
worker.on('error', (error) => console.log('error ' + error.message));
worker.on('message', (message) => {
  console.log('message ' + message);
  if (message === 'b') return;
  if (shape !== 'message') {
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
    const until = Date.now() + 300;
    while (Date.now() < until);
  }
  worker.terminate().then((code) => console.log('settled ' + code));
  console.log('after call');
});
`;

const program = (shape: string, nodeStdout: string): NodeFileProgram => ({
  name: `worker-threads-terminate-cuts-${shape}`,
  files: { 'main.js': MAIN, 'thread.js': THREAD },
  argv: ['main.js', shape],
  nodeStdout,
});

// Node 24.16.0, 2026-12-10: the same lines every run (20 unloaded, 40 beside 20 busy loops).
export const workerTerminateCutPrograms: readonly NodeFileProgram[] = [
  program('message', 'message a\nafter call\nmessage b\nexit 1\nsettled 1\n'),
  program('error', 'message up\nafter call\nerror boom\nexit 1\nsettled 1\n'),
  program('exit-code', 'message up\nafter call\nexit 5\nsettled 5\n'),
];
