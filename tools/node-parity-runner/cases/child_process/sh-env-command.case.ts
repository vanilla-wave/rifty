import type { ParityCase } from '../../src/types.ts';

/**
 * What npm scripts write to set a command's environment: `NAME=value command`
 * and `env [-i] [-u NAME] [NAME=value]… [command]` (GNU env), through `exec`.
 * A `sh -c` started without `PATH` reads dash's default `PATH`, not exported.
 */
export default {
  code: `
const cp = require('node:child_process');
const run = (line, options = {}) => new Promise((resolve) => {
  cp.exec(line, options, (error, stdout) => {
    console.log(JSON.stringify(line), error ? error.code : 0, JSON.stringify(stdout));
    resolve();
  });
});
(async () => {
  await run('FOO=3 node -e "console.log(process.env.FOO)"; echo "[$FOO]"');
  await run('env -u HOME FOO=2 node -e "console.log(process.env.FOO, process.env.HOME)"');
  await run('env -- BAR=4 node -e "console.log(process.env.BAR)"');
  await run('env -i env');
  await run('env -i FOO=1 env');
  await run('env no-such-command-xyz');
  // env's execvp: its own PATH decides; a shell-only builtin is no program.
  await run('env PATH=/no-such-dir echo hello');
  await run('env cd /');
  await run('env echo found');
  await run('env -u');
  await run('env -u a=b true');
  await run('echo "[$PATH]"', { env: {} });
})();
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 3,
} satisfies ParityCase;
