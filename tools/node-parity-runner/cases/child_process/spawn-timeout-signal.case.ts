import type { ParityCase } from '../../src/types.ts';

/**
 * `spawn`'s `timeout` and `signal` end the child with `killSignal` (SIGTERM):
 * a timeout is `exit`/`close` with the signal; an abort adds `'error'`
 * AbortError first. Bad values throw before anything starts. `exec` aborts the
 * same way and calls back the AbortError.
 */
export default {
  code: `
const cp = require('node:child_process');
const LONG = 'setTimeout(() => {}, 20000)';
const watch = (child) => new Promise((resolve) => {
  const events = [];
  child.on('error', (e) => events.push('error:' + e.name + ':' + e.code + ':' + String(e.cause?.message)));
  child.on('exit', (code, signal) => events.push('exit:' + code + ':' + signal));
  child.on('close', (code, signal) => {
    events.push('close:' + code + ':' + signal + ':' + child.killed);
    resolve(events.join(' '));
  });
});
const attempt = (label, f) => {
  try {
    f();
    console.log(label, 'ok');
  } catch (e) {
    console.log(label, e.name, e.code);
  }
};
(async () => {
  console.log('timeout-node', await watch(cp.spawn('node', ['-e', LONG], { timeout: 300 })));
  console.log('timeout-sh', await watch(cp.spawn('sh', ['-c', 'node -e "' + LONG + '"'], { timeout: 300 })));
  const ac = new AbortController();
  const aborted = watch(cp.spawn('node', ['-e', LONG], { signal: ac.signal }));
  setTimeout(() => ac.abort(new Error('stop')), 300);
  console.log('abort', await aborted);
  const pre = new AbortController();
  pre.abort(new Error('early'));
  console.log('pre-aborted', await watch(cp.spawn('node', ['-e', LONG], { signal: pre.signal })));
  console.log('finished-first', await watch(cp.spawn('node', ['-e', '0'], { timeout: 5000, signal: new AbortController().signal })));
  attempt('bad-timeout', () => cp.spawn('node', ['-e', '0'], { timeout: -1 }));
  attempt('bad-timeout-float', () => cp.spawn('node', ['-e', '0'], { timeout: 1.5 }));
  attempt('bad-signal', () => cp.spawn('node', ['-e', '0'], { signal: {} }));
  const execAbort = new AbortController();
  cp.exec('node -e "' + LONG + '"', { signal: execAbort.signal }, (error, stdout, stderr) => {
    console.log('exec-abort', error.name, error.code, JSON.stringify(stdout), JSON.stringify(stderr));
  });
  setTimeout(() => execAbort.abort(), 300);
})();
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 6,
} satisfies ParityCase;
