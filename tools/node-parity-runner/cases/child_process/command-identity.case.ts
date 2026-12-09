import type { ParityCase } from '../../src/types.ts';

/**
 * A started child announces `'spawn'` before its exit, on every route (`node`,
 * `sh -c`, a `#!` file). A `#!…node` file is the process it starts: `execve`
 * replaces the image, so the script's `process.pid` is `child.pid` and its
 * parent is the spawner. `execvp` goes past a file whose interpreter the
 * machine lacks (ENOENT) to the next `PATH` entry; so do `sh -c` (dash) and
 * `#!/usr/bin/env <program>` (env runs `program <file> <args>`).
 */
export default {
  setup: {
    files: {
      'project/bin/ident': '#!/usr/bin/env node\nconsole.log(process.pid + " " + process.ppid);\n',
      'project/first/tool': '#!/opt/no-such-interpreter/ruby\nputs "first"\n',
      'project/second/tool':
        '#!/usr/bin/env node\nconsole.log("second", process.argv.length - 2);\n',
      'project/bin/alias': '#!/usr/bin/env tool\n',
    },
  },
  cwd: '/project',
  code: `
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
// The VFS has no executable bit yet (declared); Node's execve needs it.
if (!process.versions.rifty) {
  for (const file of ['bin/ident', 'first/tool', 'second/tool', 'bin/alias']) fs.chmodSync(file, 0o755);
}
const here = process.cwd();
const PATH = [path.join(here, 'first'), path.join(here, 'second'), path.dirname(process.execPath), '/usr/bin', '/bin'].join(':');
const env = { ...process.env, PATH };
const run = (label, file, args) => new Promise((resolve) => {
  const child = cp.spawn(file, args, { env });
  const events = [];
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.on('spawn', () => events.push('spawn'));
  child.on('error', (e) => events.push('error:' + e.code));
  child.on('exit', (code, signal) => events.push('exit:' + code + ':' + signal));
  child.on('close', (code) => {
    events.push('close:' + code);
    resolve({ child, out, events });
  });
});
(async () => {
  for (const [label, file, args] of [
    ['node', 'node', ['-e', 'console.log(1)']],
    ['exec-path', process.execPath, ['-e', 'console.log(2)']],
    ['sh', 'sh', ['-c', 'echo ok']],
    ['nested-sh', 'sh', ['-c', 'sh -c "echo nested" && /bin/sh -c "echo abs"']],
    ['missing', 'no-such-command-xyz', []],
  ]) {
    const { out, events } = await run(label, file, args);
    console.log(label, JSON.stringify(out), events.join(' '));
  }
  const ident = await run('ident', './bin/ident', []);
  const [pid, ppid] = ident.out.trim().split(' ').map(Number);
  console.log('ident', pid === ident.child.pid, ppid === process.pid, ident.events.join(' '));
  const tool = await run('tool', 'tool', []);
  console.log('search-next', JSON.stringify(tool.out), tool.events.join(' '));
  const viaSh = await run('sh-search', 'sh', ['-c', 'tool']);
  console.log('sh-search-next', JSON.stringify(viaSh.out), viaSh.events.join(' '));
  const viaEnv = await run('env-search', './bin/alias', ['x']);
  console.log('env-search-next', JSON.stringify(viaEnv.out), viaEnv.events.join(' '));
})();
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 6,
} satisfies ParityCase;
