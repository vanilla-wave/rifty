import type { ParityCase } from '../../src/types.ts';

// A thread's fatal in a timer ends the thread inside that callback: a timer due in the same turn
// never runs there either (`timers/fatal-queued-timer.case.ts`); the parent sees `'error'`, then
// `'exit'` 1. Two timers of one duration created in one turn run in creation order (host FIFO).
const c: ParityCase = {
  kind: 'worker-env',
  expectedPhysicalWorkers: 1,
  setup: {
    files: {
      'w-fatal.cjs':
        "const { parentPort } = require('node:worker_threads');\n" +
        "setTimeout(() => { throw new Error('a'); }, 1);\n" +
        "setTimeout(() => parentPort.postMessage('queued'), 1);\n",
    },
  },
  code: `
    const { Worker } = require('node:worker_threads');
    const rows = [];
    const worker = new Worker(require('node:path').resolve('w-fatal.cjs'));
    worker.on('message', (message) => rows.push('message:' + message));
    worker.on('error', (error) => rows.push('error:' + error.message));
    worker.on('exit', (code) => console.log(rows.concat('exit:' + code).join(' ')));
  `,
};

export default c;
