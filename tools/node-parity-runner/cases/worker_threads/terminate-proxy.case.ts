import type { ParityCase } from '../../src/types.ts';

// A Worker behind a Proxy: Node's state lives under symbol keys, which a Proxy forwards to its
// target, so `postMessage`, `terminate()`, its 'exit' and its settle work through it.
const c: ParityCase = {
  setup: {
    files: {
      'w.cjs':
        "const { parentPort } = require('node:worker_threads');\n" +
        "parentPort.on('message', () => {});\n" +
        "parentPort.postMessage('up');\n",
    },
  },
  code: `
    const { Worker } = require('node:worker_threads');
    const { resolve } = require('node:path');
    const worker = new Worker(resolve('w.cjs'));
    const proxy = new Proxy(worker, {});
    proxy.on('exit', (code) => console.log('exit', code));
    proxy.once('message', () => {
      proxy.postMessage('x');
      console.log('posted');
      proxy.terminate().then((value) => console.log('settled', value));
    });
  `,
  // Node 24.16.0, 20 of 20 runs.
  expected: 'posted\nexit 1\nsettled 1\n',
  kind: 'worker-env',
  expectedPhysicalWorkers: 1,
};

export default c;
