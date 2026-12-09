import type { ParityCase } from '../../src/types.ts';

/**
 * Programs start command lines through the machine's `/bin/sh`: `spawn('sh',
 * ['-c', line])`, `exec(line)`, `spawn(cmd, args, { shell: true })`. The line
 * runs with the given cwd, env and stdio and the child exits with the line's
 * status; `node` inside it is a real Node child.
 */
export default {
  setup: {
    files: {
      'project/sub/marker.txt': 'here',
      'project/echo-stdin.js': "process.stdin.on('data', (d) => process.stdout.write(d));",
    },
  },
  cwd: '/project',
  code: `
const cp = require('node:child_process');
const run = (file, args, options = {}, input) => new Promise((resolve) => {
  const child = cp.spawn(file, args, options);
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  child.on('error', (e) => resolve({ error: e.code }));
  child.on('close', (code, signal) => resolve({ code, signal, out, err }));
  if (input !== undefined) child.stdin.end(input);
});
(async () => {
  const env = { ...process.env, GREETING: 'hello' };
  console.log('chain', JSON.stringify(await run('sh', ['-c', 'echo one && echo "$GREETING world"; false || echo recovered'], { env })));
  console.log('status', JSON.stringify(await run('sh', ['-c', 'false'])));
  console.log('missing', (await run('sh', ['-c', 'no-such-command-xyz'])).code);
  console.log('node-exit', JSON.stringify(await run('sh', ['-c', 'node -e "process.exit(3)"'])));
  console.log('cwd', JSON.stringify(await run('/bin/sh', ['-c', 'node -p "require(\\'fs\\').readFileSync(\\'marker.txt\\', \\'utf8\\')"'], { cwd: 'sub' })));
  console.log('stdin-cat', JSON.stringify(await run('sh', ['-c', 'cat'], {}, 'piped bytes')));
  console.log('stdin-node', JSON.stringify(await run('sh', ['-c', 'node echo-stdin.js'], {}, 'to node')));
  console.log('pipe', JSON.stringify(await run('sh', ['-c', 'echo a b c | wc -w'])));
  console.log('shell-true', JSON.stringify(await run('echo', ['"$GREETING"', 'there'], { env, shell: true })));
  await new Promise((resolve) => {
    const child = cp.exec('echo out; node -e "console.error(\\'to-err\\'); process.exit(2)"', (error, stdout, stderr) => {
      console.log('exec', error?.code, error?.cmd, JSON.stringify(stdout), JSON.stringify(stderr), child.spawnargs.length);
      resolve();
    });
  });
})();
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 4,
} satisfies ParityCase;
