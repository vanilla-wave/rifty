import type { ParityCase } from '../../src/types.ts';

// A Worker's own string-keyed properties are the guest's: rifty's state about a stop in flight
// (`stopping`, `threadEnded`) set by the guest must not keep `terminate()` from stopping the thread.
const c: ParityCase = {
  setup: {
    files: {
      'w.cjs':
        "const { parentPort } = require('node:worker_threads');\n" +
        "parentPort.on('message', () => process.exit(0));\n" +
        "parentPort.postMessage('ready');\n",
    },
  },
  code: `
    const { Worker } = require('node:worker_threads');
    const { resolve } = require('node:path');
    const worker = new Worker(resolve('w.cjs'));
    worker.stopping = true;
    worker.threadEnded = true;
    worker.on('exit', (code) => console.log('exit', code));
    worker.once('message', () => {
      worker.terminate().then((code) => console.log('settled', code));
      console.log('after call');
      setTimeout(() => worker.postMessage('finish'), 10);
    });
  `,
  // Node 24.16.0, 20 of 20 runs.
  expected: 'after call\nexit 1\nsettled 1\n',
  kind: 'worker-env',
  expectedPhysicalWorkers: 1,
};

export default c;
