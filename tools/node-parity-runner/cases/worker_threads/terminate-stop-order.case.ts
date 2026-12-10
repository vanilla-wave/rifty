import type { ParityCase } from '../../src/types.ts';

// Node's `terminate()` stops the thread before it adds its own 'exit' listener: a guest
// 'newListener' hook that wakes the thread then runs no more thread code.
const c: ParityCase = {
  setup: {
    files: {
      'w.cjs':
        "const { parentPort, workerData } = require('node:worker_threads');\n" +
        'const flag = new Int32Array(workerData);\n' +
        "parentPort.postMessage('ready');\n" +
        'Atomics.wait(flag, 0, 0);\n' +
        'Atomics.store(flag, 1, 1);\n' +
        'Atomics.notify(flag, 1);\n' +
        'setInterval(() => {}, 1000);\n',
    },
  },
  code: `
    const { Worker } = require('node:worker_threads');
    const { resolve } = require('node:path');
    const flag = new Int32Array(new SharedArrayBuffer(8));
    const worker = new Worker(resolve('w.cjs'), { workerData: flag.buffer });
    worker.once('message', () => {
      worker.once('newListener', (event) => {
        if (event !== 'exit') return;
        Atomics.store(flag, 0, 1);
        Atomics.notify(flag, 0);
        console.log('thread ran', Atomics.wait(flag, 1, 0, 1000), Atomics.load(flag, 1));
      });
      worker.terminate().then((code) => console.log('settled', code));
    });
  `,
  // Node 24.16.0, 20 of 20 runs.
  expected: 'thread ran timed-out 0\nsettled 1\n',
  kind: 'worker-env',
  expectedPhysicalWorkers: 1,
};

export default c;
