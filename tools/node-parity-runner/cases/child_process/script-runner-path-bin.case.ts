import type { ParityCase } from '../../src/types.ts';

const cli = `#!/usr/bin/env node
console.log('my-bin', JSON.stringify(process.argv.slice(2)), process.env.PATH.split(':')[0].endsWith('/node_modules/.bin'));
`;

/**
 * What npm's script runner does for `npm run` / lifecycle scripts: prepend the
 * `node_modules/.bin` directories to `PATH` and run the script through
 * `sh -c` with inherited stdio. Beside it, a plain program starts the same bin
 * by name through `PATH` (`execFile`), as `execvp` finds it.
 */
export default {
  setup: {
    files: {
      'project/package.json': '{"name":"app","version":"1.0.0"}',
      'project/node_modules/my-pkg/package.json':
        '{"name":"my-pkg","version":"1.0.0","bin":{"my-bin":"cli.js"}}',
      'project/node_modules/my-pkg/cli.js': cli,
      // npm links this as a symlink; the VFS has none yet, so both sides get a copy.
      'project/node_modules/.bin/my-bin': cli,
    },
  },
  cwd: '/project',
  code: `
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
// The VFS has no executable bit yet (declared); Node's execve needs it.
if (!process.versions.rifty) fs.chmodSync('node_modules/.bin/my-bin', 0o755);
const bin = path.join(process.cwd(), 'node_modules', '.bin');
// The harness parent has an empty env; a login shell (Workbench, a real machine) has a PATH.
const env = { ...process.env, PATH: [bin, process.env.PATH ?? '/usr/bin:/bin'].join(':') };
const script = 'node -e "console.log(process.argv.length, process.execArgv[0])" && my-bin --flag';
const child = cp.spawn('sh', ['-c', script], { env, stdio: 'inherit' });
child.on('close', (code, signal) => {
  console.log('script exit', code, signal);
  cp.execFile('my-bin', ['plain', 'two words'], { env }, (error, stdout, stderr) => {
    console.log('execFile', error, JSON.stringify(stdout), JSON.stringify(stderr));
  });
});
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 3,
} satisfies ParityCase;
