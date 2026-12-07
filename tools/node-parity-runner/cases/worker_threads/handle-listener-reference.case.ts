import type { ParityCase } from '../../src/types.ts';

// ADR-0446: after unref(), the first 'message' listener references the
// Worker's public port again (Node's setupPortReferencing), so the parent
// stays alive for the worker's message. A once() listener holds only until it
// fires: after late1 the parent exits though the second Worker lives on, as in
// Node. No 'exit' listener: with only the public port referenced, Node's
// 'exit' delivery depends on its loop timing (evidence §Unref'd port hold).
// Order by cause, not by timers (300 ms vs 1100 ms raced the two workers'
// start-up): the second Worker answers late1 only to the parent's 'go', sent
// from the first Worker's message. It then idles and never ends on its own: a
// host whose once() keeps holding hangs, and the runner's case bound fails that.
const port = "const { parentPort } = require('node:worker_threads');\n";
const c: ParityCase = {
  setup: {
    files: {
      'w-late.cjs': `${port}parentPort.postMessage('late');\n`,
      'w-two.cjs': `${port}parentPort.once('message', () => {\n  parentPort.postMessage('late1');\n  setInterval(() => {}, 1000);\n});\n`,
    },
  },
  code: `
    const { Worker } = require('node:worker_threads');
    const { resolve } = require('node:path');
    const first = new Worker(resolve('w-late.cjs'));
    const second = new Worker(resolve('w-two.cjs'));
    first.unref();
    first.on('message', (message) => {
      console.log('first message', message);
      second.postMessage('go');
    });
    second.unref();
    second.once('message', (message) => console.log('second message', message));
    console.log('start');
  `,
  expected: 'start\nfirst message late\nsecond message late1\n',
  kind: 'worker-env',
  expectedPhysicalWorkers: 2,
};

export default c;
