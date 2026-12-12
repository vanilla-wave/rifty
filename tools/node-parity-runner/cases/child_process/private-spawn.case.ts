import type { ParityCase } from '../../src/types.ts';

export default {
  // Seed a disposable guest process so the shell and nested spawn inherit the same cwd.
  stdin: [],
  expected: 'true leaf 0 leaf 0',
  cwd: '/project',
  setup: {
    files: {
      'project/leaf.cjs': "process.stdout.write('leaf');",
      'project/parent.cjs': `
        const leaf = require('child_process').spawn('node', ['leaf.cjs']);
        leaf.stdout.on('data', chunk => process.stdout.write(chunk));
      `,
    },
  },
  code: `
    const cp = require('node:child_process');
    const start = cp.spawn;
    let calls = 0;
    cp.spawn = (...args) => { calls++; return start(...args); };
    cp.exec('node leaf.cjs', (err, stdout) => {
      let out = '';
      const child = start('node', ['parent.cjs'], {cwd: require('process').cwd()});
      child.stderr.on('data', bytes => { out += bytes; });
      child.stdout.on('data', bytes => { out += bytes; });
      child.on('close', code => {
        cp.spawn = start;
        console.log(err === null, stdout, code, out, calls);
      });
    });
  `,
} satisfies ParityCase;
