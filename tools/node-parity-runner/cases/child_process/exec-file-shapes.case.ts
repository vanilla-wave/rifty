import type { ParityCase } from '../../src/types.ts';

/**
 * What a found file runs is decided by the file (`execve`): its `#!` line.
 * `#!/usr/bin/env node` is Node; an absolute interpreter the machine lacks is
 * ENOENT (no process); `#!/usr/bin/env <missing>` runs env, which exits 127.
 * A direct spawn and the same name typed into `sh -c` agree.
 */
export default {
  setup: {
    files: {
      'project/bin/env-node':
        "#!/usr/bin/env node\nconsole.log('env-node', process.argv.slice(2).join('|'));\n",
      'project/bin/bad-interp': '#!/nonexistent/interpreter\necho never\n',
      'project/bin/env-missing': '#!/usr/bin/env no-such-interpreter-xyz\necho never\n',
    },
  },
  cwd: '/project',
  code: `
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const names = ['env-node', 'bad-interp', 'env-missing'];
// The VFS has no executable bit yet (declared); Node's execve needs it.
if (!process.versions.rifty) for (const name of names) fs.chmodSync(path.join('bin', name), 0o755);
const env = { PATH: [path.join(process.cwd(), 'bin'), process.env.PATH ?? '/usr/bin:/bin'].join(':') };
const run = (file, args) => new Promise((resolve) => {
  const child = cp.spawn(file, args, { env });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  child.on('error', (e) => resolve({ error: e.code, syscall: e.syscall }));
  child.on('close', (code) => resolve({ code, out, noSuchFile: err.includes('No such file or directory') }));
});
(async () => {
  for (const name of names) {
    console.log('spawn', name, JSON.stringify(await run(name, ['a b', 'c'])));
    console.log('sh -c', name, (await run('sh', ['-c', name + ' x'])).code);
  }
})();
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 2,
} satisfies ParityCase;
