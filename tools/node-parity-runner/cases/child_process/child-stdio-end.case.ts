import type { ParityCase } from '../../src/types.ts';

/**
 * How a started child's stdio ends: at exit stdin is destroyed (a later write
 * fails), each readable pipe flows to `'end'` whether read or not, then
 * closes; `'close'` comes after both ended. A kill's `'exit'` is never
 * reported inside `kill()`: listeners added after it still see `'spawn'`,
 * `'exit'`, `'close'`.
 */
export default {
  code: `
const cp = require('node:child_process');
const { finished } = require('node:stream');
const run = (label, file, args, read) => new Promise((resolve) => {
  const child = cp.spawn(file, args);
  let stdinDone = false;
  // Not the errors' codes: rifty's io finished/write after destroy (epic node-streams-as-in-node).
  finished(child.stdin, () => { stdinDone = true; });
  if (read) child.stdout.on('data', () => {});
  child.on('close', (code, signal) => {
    const atClose = [child.stdout.readableEnded, child.stderr.readableEnded, child.stdin.destroyed];
    setTimeout(() => {
      const returned = child.stdin.write('late', (err) => {
        console.log(label, code, signal, JSON.stringify(atClose), child.stdout.destroyed,
          child.stderr.destroyed, stdinDone, returned, err instanceof Error);
        resolve();
      });
    }, 50);
  });
});
(async () => {
  await run('node-read', 'node', ['-e', 'console.log("out"); console.error("err")'], true);
  await run('node-unread', 'node', ['-e', 'console.log("out"); console.error("err")'], false);
  await run('sh-unread', 'sh', ['-c', 'echo out; node -e "console.error(1)"'], false);
  await run('sh-read', 'sh', ['-c', 'echo out'], true);
  const child = cp.spawn('node', ['-e', 'setTimeout(() => {}, 20000)']);
  const killed = child.kill();
  const events = [];
  child.on('spawn', () => events.push('spawn'));
  child.on('exit', (code, signal) => events.push('exit:' + code + ':' + signal));
  child.on('close', (code, signal) => {
    events.push('close:' + code + ':' + signal);
    console.log('kill-at-once', killed, events.join(' '));
  });
})();
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 4,
} satisfies ParityCase;
