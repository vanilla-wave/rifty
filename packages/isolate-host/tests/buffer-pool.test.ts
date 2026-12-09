/**
 * The guest's small Buffers are views into Node's pool slab, in the isolate as in Node (backlog
 * runtime-js/buffer-alloc-unsafe-pool): the parity cases' programs (the in-process run is the parity
 * runner's) and the slab's untransferable mark, `runCode` and `sandbox.exec` against live `node -e`.
 * Each run's realm makes its own slab: a later run never sees an earlier one's bytes.
 */
import { expect, it } from 'vitest';
import poolSlices from '../../../tools/node-parity-runner/cases/buffer/pool-slices.case.ts';
import poolSpent from '../../../tools/node-parity-runner/cases/buffer/pool-spent-by-modules.case.ts';
import fsPool from '../../../tools/node-parity-runner/cases/fs/read-write-buffer-pool.case.ts';
import { createSandbox, runCode } from '../src/index.ts';
import { nodeEval } from './support.ts';

const clean = (stdout: string) => ({ stdout, stderr: '', exitCode: 0 });

const START = `const a = Buffer.allocUnsafe(8), b = Buffer.allocUnsafe(8);
console.log(a.buffer.byteLength, a.byteOffset, b.byteOffset, a.buffer === b.buffer, Buffer.from('ab').buffer.byteLength, Buffer.poolSize);`;

const UNTRANSFERABLE = `const show = (e) => [e.constructor.name, e.name, JSON.stringify(e.message)].join(' ');
const t = (label, f) => { try { console.log(label, 'ok', f()); } catch (e) { console.log(label, show(e)); } };
const b = Buffer.from('ab');
t('transfer()', () => b.buffer.transfer().byteLength);
t('transferToFixedLength()', () => b.buffer.transferToFixedLength().byteLength);
console.log('pool intact', b.toString(), b.buffer.byteLength, Buffer.from('cd').toString());
t('own store', () => Buffer.allocUnsafeSlow(2).buffer.transfer().byteLength);`;

const programs = [
  ['first slices at program start', START],
  ['which calls pool, where', poolSlices.code],
  ['fs and the pool', fsPool.code],
  ['what modules spend', poolSpent.code],
  ['the slab is untransferable', UNTRANSFERABLE],
] as const;

for (const [name, code] of programs) {
  it(`runCode: ${name}, as Node`, async () => {
    const oracle = await nodeEval(code);
    expect(oracle.code).toBe(0);
    const result = await runCode(code, { timeoutMs: 30_000 });
    expect({ stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode }).toEqual(
      clean(oracle.stdout),
    );
  });
}

it('sandbox exec: fs and the pool, as Node', async () => {
  const oracle = await nodeEval(fsPool.code);
  const sandbox = await createSandbox();
  try {
    await sandbox.writeFile('/workspace/main.js', fsPool.code);
    const result = await sandbox.exec('/workspace/main.js', { timeoutMs: 30_000 });
    expect({ stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode }).toEqual(
      clean(oracle.stdout),
    );
  } finally {
    await sandbox.destroy();
  }
});

// A slab holding `marker` bytes (a pooled string, a pooled file read) leaves with its run.
const WRITE = `const fs = require('fs');
const s = Buffer.from('pool-secret-7f3a');
fs.writeFileSync('/workspace/k', 'pool-secret-7f3a', 'latin1');
fs.readFileSync('/workspace/k');
console.log(s.byteOffset > 0 || s.buffer.byteLength === Buffer.poolSize);`;
const READ = `const slab = Buffer.from(Buffer.allocUnsafe(1).buffer);
console.log(Buffer.allocUnsafe(1).byteOffset, slab.includes('pool-secret-7f3a'));`;

it('two execs of one sandbox: the second run starts its own slab, empty of the first', async () => {
  const sandbox = await createSandbox();
  try {
    await sandbox.writeFile('/workspace/w.js', WRITE);
    await sandbox.writeFile('/workspace/r.js', READ);
    expect((await sandbox.exec('/workspace/w.js', { timeoutMs: 30_000 })).stdout).toBe('true\n');
    expect((await sandbox.exec('/workspace/r.js', { timeoutMs: 30_000 })).stdout).toBe('8 false\n');
  } finally {
    await sandbox.destroy();
  }
});

it('two runCode calls at once: neither sees the other slab', async () => {
  const [w, r] = await Promise.all([
    runCode(`${WRITE.replaceAll('/workspace/k', 'k')}`, { timeoutMs: 30_000 }),
    runCode(READ, { timeoutMs: 30_000 }),
  ]);
  expect(w.stdout).toBe('true\n');
  expect(r.stdout).toBe('8 false\n');
});
