import type { ParityCase } from '../../src/types.ts';
import { DROP_WASI_WARNING_JS, WASI_GUEST_JS } from './guest.ts';

// Guest fd 1/2 reach the process's stdout/stderr — by default and with explicit
// `stdout: 1, stderr: 2` — and `stdout: 2, stderr: 1` cross-routes them. Each
// child's two streams are read apart, so a write on the wrong stream is a diff.
// `bytes`: the process gets the guest's bytes (hex), not text decoded per write —
// a leading BOM per write, an invalid byte, a code point split across two writes.
const G1 = [0x67, 0x31, 0x0a];
const G2 = [0x67, 0x32, 0x0a];
const MODES = {
  default: [
    {},
    [
      { write: 1, bytes: G1 },
      { write: 2, bytes: G2 },
    ],
  ],
  explicit: [
    { stdout: 1, stderr: 2 },
    [
      { write: 1, bytes: G1 },
      { write: 2, bytes: G2 },
    ],
  ],
  cross: [
    { stdout: 2, stderr: 1 },
    [
      { write: 1, bytes: G1 },
      { write: 2, bytes: G2 },
    ],
  ],
  bytes: [
    {},
    [
      { write: 1, bytes: [0xef, 0xbb, 0xbf, 0x68, 0x69, 0xff, 0x0a] },
      { write: 1, bytes: [0xef, 0xbb, 0xbf, 0xe2, 0x82] },
      { write: 1, bytes: [0xac, 0x0a] },
      { write: 2, bytes: [0xef, 0xbb, 0xbf, 0xf0, 0x9f] },
      { write: 2, bytes: [0x98, 0x80, 0xc3] },
    ],
  ],
};

const c: ParityCase = {
  kind: 'child-worker',
  expectedPhysicalWorkers: Object.keys(MODES).length,
  setup: {
    files: {
      'guest.js': `
        ${DROP_WASI_WARNING_JS}
        ${WASI_GUEST_JS}
        const [options, ops] = ${JSON.stringify(MODES)}[process.argv[2]];
        process.stdout.write('js-out\\n');
        const errnos = runGuest(options, ops);
        process.stderr.write('js-err ' + JSON.stringify(errnos) + '\\n');
      `,
    },
  },
  code: `
    const { spawn } = require('node:child_process');
    const run = (mode) =>
      new Promise((resolve, reject) => {
        const child = spawn('node', ['guest.js', mode]);
        const out = [];
        const err = [];
        child.stdout.on('data', (chunk) => out.push(chunk));
        child.stderr.on('data', (chunk) => err.push(chunk));
        child.on('error', reject);
        const show = (chunks) => {
          const bytes = Buffer.concat(chunks);
          return mode === 'bytes' ? bytes.toString('hex') : JSON.stringify(bytes.toString());
        };
        child.on('close', (code) => resolve(mode + ' ' + code + ' out=' + show(out) + ' err=' + show(err)));
      });
    (async () => {
      for (const mode of ${JSON.stringify(Object.keys(MODES))}) console.log(await run(mode));
    })();
  `,
  expected:
    'default 0 out="js-out\\ng1\\n" err="g2\\njs-err [0,0]\\n"\n' +
    'explicit 0 out="js-out\\ng1\\n" err="g2\\njs-err [0,0]\\n"\n' +
    'cross 0 out="js-out\\ng2\\n" err="g1\\njs-err [0,0]\\n"\n' +
    // js-out\n · guest BOM hi 0xff \n · BOM, € split 2+1 bytes
    'bytes 0 out=6a732d6f75740aefbbbf6869ff0aefbbbfe282ac0a' +
    // guest BOM, 😀 split 2+2 bytes, a dangling lead byte · js-err [0,0,0,0,0]\n
    ' err=efbbbff09f9880c36a732d657272205b302c302c302c302c305d0a\n',
};

export default c;
