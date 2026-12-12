/**
 * An unhandled rejection whose program goes on allocating in the same turn: Node exits 1 with the
 * report; here a young GC before isolated-vm's task epilogue takes its weak record (#589) unless the
 * young generation has room for that allocation. From a limit of 128 the worker gives each isolate Node's own 16 MiB
 * semi-spaces inside isolated-vm's heap size (`child/main.ts` `youngRoom`); without them a
 * semi-space is 2 MiB at the default limit and these 3 MiB lose every report. Measured room (exit 1
 * held up to): `backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc`. Rates of the
 * programs no row holds: `scripts/measure-edges.mjs`.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSandbox, runCode } from '../src/index.ts';
import { smallArtifact } from './small-template.ts';
import { nodeEval, nodeRun } from './support.ts';

/** 3 MiB of escaping garbage (an optimizer keeps escaping allocations). */
const ALLOC =
  'for (let i = 0, x; i < 3 * 8 * 1024; i++) { x = new Array(14).fill(i); globalThis.__x = x; }';
const PROGRAMS: Readonly<Record<string, string>> = {
  'async throw, then allocation': `(async () => { throw new Error('boom'); })(); ${ALLOC}`,
  'Promise.reject, then allocation': `Promise.reject(new Error('boom')); ${ALLOC}`,
  'a timer’s rejection, then allocation in its callback': `setTimeout(() => { Promise.reject(new Error('boom')); ${ALLOC} }, 1);`,
};
const template = smallArtifact({ 'lib/index.js': 'module.exports = 1;' });

async function nodeFile(code: string): Promise<{ status: number | null; stderr: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'isolate-host-oracle-'));
  try {
    writeFileSync(join(dir, 'main.js'), code);
    return await nodeRun(['main.js'], { cwd: dir, env: {}, stdin: 'ignore', timeout: 30_000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('a rejection, then allocation in its turn: Node’s exit 1 and report', () => {
  for (const [name, code] of Object.entries(PROGRAMS)) {
    it.concurrent(`${name} — runCode`, async () => {
      const node = await nodeEval(code);
      expect([node.code, node.stderr.includes('Error: boom')]).toEqual([1, true]);
      const r = await runCode(code, { timeoutMs: 20_000 });
      expect([r.exitCode, r.stderr.includes('Error: boom')]).toEqual([1, true]);
    });
    for (const lane of ['sandbox exec', 'sandbox over a template exec'] as const) {
      it.concurrent(`${name} — ${lane}`, async () => {
        const node = await nodeFile(code);
        expect([node.status, node.stderr.includes('Error: boom')]).toEqual([1, true]);
        const sandbox = await createSandbox(lane === 'sandbox exec' ? {} : { template });
        try {
          await sandbox.writeFile('main.js', code);
          const r = await sandbox.exec('main.js', { timeoutMs: 20_000 });
          expect([r.exitCode, r.stderr.includes('Error: boom')]).toEqual([1, true]);
        } finally {
          await sandbox.destroy();
        }
      });
    }
  }
});
