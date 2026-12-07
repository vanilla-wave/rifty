import type { ParityCase } from '../../src/types.ts';
import { WASI_GUEST_JS } from './guest.ts';

// A child on rifty's same-realm route (no physical Worker) has no synchronous stdin; spawned
// with stdin 'ignore' (Node: /dev/null) its node:wasi guest reads EOF, as Node's. The child's stderr
// (Node's ExperimentalWarning) is not compared.
const c: ParityCase = {
  patchesSharedRealm: true,
  cwd: '/project',
  stdin: [],
  setup: {
    files: {
      'project/guest.js': `
        ${WASI_GUEST_JS}
        process.stdout.write(JSON.stringify(runGuest({}, [{ echo: [0, 1, 16] }])));
      `,
    },
  },
  code: `
    const { spawn } = require('node:child_process');
    const child = spawn('node', ['guest.js'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.resume();
    child.on('close', (code) => console.log(code + ' errnos=' + out));
  `,
  expected: '0 errnos=[[0,0]]\n',
};

export default c;
