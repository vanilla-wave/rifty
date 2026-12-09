import type { ParityCase } from '../../src/types.ts';

// ADR-0594: `node <file>.mjs` children whose entry evaluation is the only pending work end as Node
// (warning + 13, `exitCode`, `'exit'`); a CommonJS entry's stalled `import()` ends 0; awaits on real
// work (zlib) end as before. One child at a time, each reported on its 'close'. The children
// print with `process.stdout.write`: this harness's program launch installs no console
// (`backlog/toolchain-build/parity-child-worker-program-console`).
const c: ParityCase = {
  kind: 'child-worker',
  expectedPhysicalWorkers: 6,
  setup: {
    files: {
      'entry.mjs': `const out = (s) => process.stdout.write(s + '\\n'); out('a'); await new Promise(() => {}); out('b');`,
      'unref.mjs': `const out = (s) => process.stdout.write(s + '\\n');\nawait new Promise((r) => setTimeout(r, 200).unref());\nout('b');`,
      'code.mjs': 'process.exitCode = 3; await new Promise(() => {});',
      'listener.mjs': `process.on('exit', (c) => process.stdout.write('exit ' + c + '\\n')); await new Promise(() => {});`,
      'cjs.js': `import('./stall.mjs').then(() => process.stdout.write('then\\n')); process.stdout.write('sync end\\n');`,
      'stall.mjs': 'await new Promise(() => {});',
      'zlib.mjs': `import zlib from 'node:zlib'; import { promisify } from 'node:util';
const packed = await promisify(zlib.gzip)('hello');
process.stdout.write(String(await promisify(zlib.gunzip)(packed)) + '\\n');`,
    },
  },
  code: `
    const { spawn } = require('node:child_process');
    const { pathToFileURL } = require('node:url');
    const here = pathToFileURL(require('node:path').join(process.cwd(), '_')).href.slice(0, -1);
    const files = ['entry.mjs', 'unref.mjs', 'code.mjs', 'listener.mjs', 'cjs.js', 'zlib.mjs'];
    const next = (i) => {
      if (i === files.length) return;
      const child = spawn('node', [files[i]], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      child.stdout.on('data', (chunk) => { out += chunk; });
      child.stderr.on('data', (chunk) => { err += chunk; });
      child.on('close', (code) => {
        console.log(files[i], code, JSON.stringify(out), JSON.stringify(err.split(here).join('<cwd>')));
        next(i + 1);
      });
    };
    next(0);
  `,
};

export default c;
