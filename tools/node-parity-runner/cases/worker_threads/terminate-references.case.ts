import type { ParityCase } from '../../src/types.ts';

// Node's `terminate()` calls the public `this.ref()` first: an unref'd Worker holds its parent
// again until its 'exit', which settles the promise (rifty: from the thread's end, PR #759).
const c: ParityCase = {
  setup: {
    files: {
      'w-idle.cjs': "require('node:worker_threads');\n" + 'setInterval(() => {}, 1000);\n',
    },
  },
  code: `
    const { Worker } = require('node:worker_threads');
    const { resolve } = require('node:path');
    const worker = new Worker(resolve('w-idle.cjs'));
    const symbols = Object.getOwnPropertySymbols(worker);
    const kHandle = symbols.find((s) => s.toString().includes('kHandle'));
    const kPublicPort = symbols.find((s) => s.toString().includes('kPublicPort'));
    const flags = () => worker[kHandle]?.hasRef() + ',' + worker[kPublicPort]?.hasRef();
    worker.on('exit', (code) => console.log('exit', code, flags()));
    worker.once('online', () => {
      worker.unref();
      console.log('unref', flags());
      const ref = worker.ref;
      worker.ref = function () {
        console.log('ref called');
        return ref.call(this);
      };
      worker.terminate().then((value) => console.log('settled', value));
      console.log('terminate', flags());
    });
  `,
  // Node 24.16.0, 20 of 20 runs.
  expected:
    'unref false,false\n' +
    'ref called\n' +
    'terminate true,true\n' +
    'exit 1 undefined,undefined\n' +
    'settled 1\n',
  kind: 'worker-env',
  expectedPhysicalWorkers: 1,
};

export default c;
