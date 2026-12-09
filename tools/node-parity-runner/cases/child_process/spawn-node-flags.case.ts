import type { ParityCase } from '../../src/types.ts';

/**
 * `node` started with flags runs as Node: `-e`/`--eval`, `-p`/`--print`, the
 * `--` terminator, `-r` preloads, and `process.execPath` as the command — never
 * a flag loaded as an entry file (`Cannot find module '<cwd>/-e'`).
 */
export default {
  setup: {
    files: {
      'project/pre.js': 'globalThis.PRELOADED = "yes";',
      'project/main.js': `
        console.log(JSON.stringify({
          preloaded: globalThis.PRELOADED,
          args: process.argv.slice(2),
          execArgv: process.execArgv,
        }));
      `,
    },
  },
  cwd: '/project',
  code: `
const cp = require('node:child_process');
const run = (file, args) => new Promise((resolve) => {
  const child = cp.spawn(file, args);
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  child.on('error', (e) => resolve({ error: e.code }));
  child.on('close', (code, signal) => resolve({ code, signal, out, err }));
});
(async () => {
  console.log('execPath -e', JSON.stringify(await run(process.execPath, ['-e', 'console.log(process.argv.length, typeof require, typeof module)'])));
  console.log('-p', JSON.stringify(await run('node', ['-p', '6 * 7'])));
  console.log('--eval --', JSON.stringify(await run('node', ['--eval', 'console.log(process.argv.slice(1))', '--', 'a', 'two words'])));
  console.log('-pe', JSON.stringify(await run('node', ['-pe', '[1, 2].length'])));
  console.log('-r', JSON.stringify(await run('node', ['-r', './pre.js', 'main.js', 'x'])));
  console.log('-e usage', JSON.stringify(await run('node', ['-e'])));
  // \`-pe ''\` evaluates the empty program; \`-p -e <src>\`: -p takes no option as its source.
  console.log('-pe empty', JSON.stringify(await run('node', ['-pe', ''])));
  console.log('-p -e', JSON.stringify(await run('node', ['-p', '-e', '1 + 2'])));
  await new Promise((resolve) => cp.execFile(process.execPath, ['-p', 'process.argv.length'], (error, stdout) => {
    console.log('execFile', error, JSON.stringify(stdout));
    resolve();
  }));
})();
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 8,
} satisfies ParityCase;
