import type { ParityCase } from '../../src/types.ts';
import { DROP_WASI_WARNING_JS, WASI_GUEST_JS } from './guest.ts';

// Guest fd 0 reads the process's stdin (piped: bytes, then EOF), by default and with
// `stdin: 0`; a child spawned with stdin 'ignore' (Node: /dev/null) reads EOF at once.
const OPTIONS = {
  default: {},
  stdin0: { stdin: 0 },
  ignore: {},
};

const c: ParityCase = {
  kind: 'child-worker',
  expectedPhysicalWorkers: Object.keys(OPTIONS).length,
  setup: {
    files: {
      'guest.js': `
        ${DROP_WASI_WARNING_JS}
        ${WASI_GUEST_JS}
        const options = ${JSON.stringify(OPTIONS)}[process.argv[2]];
        const errnos = runGuest(options, [
          { echo: [0, 1, 64] },
          { echo: [0, 1, 64] },
        ]);
        process.stderr.write(JSON.stringify(errnos));
      `,
    },
  },
  code: `
    const { spawn } = require('node:child_process');
    const run = (mode) =>
      new Promise((resolve, reject) => {
        const stdin = mode === 'ignore' ? 'ignore' : 'pipe';
        const child = spawn('node', ['guest.js', mode], { stdio: [stdin, 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        child.stdout.on('data', (chunk) => { out += chunk; });
        child.stderr.on('data', (chunk) => { err += chunk; });
        child.on('error', reject);
        child.on('close', (code) => resolve(mode + ' ' + code + ' out=' + JSON.stringify(out) + ' errnos=' + err));
        child.stdin?.end('in-bytes\\n');
      });
    (async () => {
      for (const mode of ${JSON.stringify(Object.keys(OPTIONS))}) console.log(await run(mode));
    })();
  `,
  expected:
    'default 0 out="in-bytes\\n" errnos=[[0,0],[0,0]]\n' +
    'stdin0 0 out="in-bytes\\n" errnos=[[0,0],[0,0]]\n' +
    'ignore 0 out="" errnos=[[0,0],[0,0]]\n',
};

export default c;
