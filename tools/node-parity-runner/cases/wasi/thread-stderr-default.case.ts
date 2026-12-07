import type { ParityCase } from '../../src/types.ts';
import { DROP_WASI_WARNING_JS, WASI_GUEST_JS } from './guest.ts';

// Incident #565 shape: the WASI instance lives in a worker_threads thread, default
// options; a Rust panic hook writes its message to guest fd 2 before the abort. It
// reaches the process's stderr once, in write order (guest fd 1: stdout, before the
// Worker's 'exit'). The thread prints nothing else: Node writes guest fd 1/2
// straight to the host fds while a thread's console/parentPort output crosses to the
// parent first, so their relative order is a race in Node itself.
const c: ParityCase = {
  kind: 'worker-env',
  expectedPhysicalWorkers: 1,
  stderr: true,
  setup: {
    files: {
      'thread.js': `
        ${DROP_WASI_WARNING_JS}
        ${WASI_GUEST_JS}
        require('node:worker_threads');
        const text = (s) => [...new TextEncoder().encode(s)];
        const errnos = runGuest({}, [
          { write: 2, bytes: text("thread '<unnamed>' panicked at src/lib.rs:1:1:\\nboom\\n") },
          { write: 1, bytes: text('guest-out\\n') },
          { write: 2, bytes: text('wasm-abort\\n') },
        ]);
        if (errnos.some((errno) => errno !== 0)) throw new Error('errnos ' + errnos);
      `,
    },
  },
  code: `
    const { Worker } = require('node:worker_threads');
    const { resolve } = require('node:path');
    new Worker(resolve('thread.js')).on('exit', (code) => console.log('exit', code));
  `,
  expected:
    'guest-out\nexit 0\n' +
    "--- stderr ---\nthread '<unnamed>' panicked at src/lib.rs:1:1:\nboom\nwasm-abort\n",
};

export default c;
