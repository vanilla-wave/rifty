import type { ParityCase } from '../../src/types.ts';

// Node's `terminate(callback)` (DEP0132): `this.ref()` first (a throwing `ref` leaves no callback),
// a DeprecationWarning per call, the callback on 'exit' with `(null, code)` beside the promise; a
// call after 'exit' warns and adds no listener.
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
    process.on('warning', (w) => console.log('warning', w.name, w.code, w.message));
    worker.on('exit', (code) => {
      console.log('exit', code);
      const before = worker.listenerCount('exit');
      const late = worker.terminate((error, value) => console.log('late callback', error, value));
      console.log('late listeners added', worker.listenerCount('exit') - before);
      late.then((value) => console.log('late settled', value));
    });
    worker.once('online', () => {
      const ref = worker.ref;
      worker.ref = () => {
        throw new Error('ref threw');
      };
      try {
        worker.terminate((error, value) => console.log('lost callback', error, value));
      } catch (error) {
        console.log('caught', error.message);
      }
      worker.ref = ref;
      const result = worker.terminate((error, value) => console.log('callback', error, value));
      console.log('returns', typeof result.then);
      result.then((value) => console.log('settled', value));
    });
  `,
  // Node 24.16.0, 20 of 20 runs.
  expected:
    'caught ref threw\n' +
    'returns function\n' +
    'warning DeprecationWarning DEP0132 Passing a callback to worker.terminate() is deprecated. It returns a Promise instead.\n' +
    'exit 1\n' +
    'late listeners added 0\n' +
    'callback null 1\n' +
    'warning DeprecationWarning DEP0132 Passing a callback to worker.terminate() is deprecated. It returns a Promise instead.\n' +
    'late settled undefined\n' +
    'settled 1\n',
  kind: 'worker-env',
  expectedPhysicalWorkers: 1,
};

export default c;
