import type { ParityCase } from '../../src/types.ts';

// A child spawned with stdin 'ignore' reads Node's /dev/null: `fs.readSync(0)` is 0 at
// once, and `process.stdin` ends.
const c: ParityCase = {
  kind: 'child-worker',
  expectedPhysicalWorkers: 1,
  setup: {
    files: {
      'child.js': `
        const fs = require('node:fs');
        process.stdout.write('readSync ' + fs.readSync(0, Buffer.alloc(8), 0, 8, null) + '\\n');
        process.stdin.on('data', (chunk) => process.stdout.write('data ' + chunk.length + '\\n'));
        process.stdin.on('end', () => process.stdout.write('end\\n'));
      `,
    },
  },
  code: `
    const { spawn } = require('node:child_process');
    const child = spawn('node', ['child.js'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.on('close', (code) => console.log(code + ' ' + JSON.stringify(out)));
  `,
  expected: '0 "readSync 0\\nend\\n"\n',
};

export default c;
