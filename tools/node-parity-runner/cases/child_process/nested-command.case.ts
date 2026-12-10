import type { ParityCase } from '../../src/types.ts';

/**
 * A `node` child runs commands of its own (PR #729 review r7): the machine's `/bin/sh` and
 * programs serve every process, not only the first. (`spawnSync` of a command: a named gap.)
 */
export default {
  setup: {
    files: {
      'project/inner.js': `
const cp = require('node:child_process');
const show = (route, error, out) => console.log(route, error ? error.code : null, JSON.stringify(String(out)));
cp.exec('echo via-exec', (e, out) => {
  show('exec', e, out);
  cp.execFile('/bin/sh', ['-c', 'echo via-execFile'], (e2, out2) => {
    show('execFile', e2, out2);
  });
});
`,
    },
  },
  cwd: '/project',
  kind: 'child-worker',
  expectedPhysicalWorkers: 1,
  code: `
const cp = require('node:child_process');
cp.execFile(process.execPath, ['inner.js'], (e, out, err) => {
  console.log(e ? e.code : null);
  process.stdout.write(out);
  process.stdout.write(err);
});
`,
} satisfies ParityCase;
