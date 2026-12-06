/**
 * A rejection report V8's own minor GC task took (PR #486 round 6): V8 posts a young-generation
 * GC as a platform task (at 80 % of the young heap), isolated-vm runs the tasks beside a host task
 * before that task's epilogue reads its weak rejection records, so a promise nobody holds, rejected in
 * V8's WebAssembly task, was collected and the run ended 0 with an empty stderr (Node: 1). Which run loses
 * is the heap's phase: each prefix is a different one. Concurrent: an idle process loses too, rarely.
 * `backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc`.
 */
import { describe, expect, it } from 'vitest';
import { createSandbox } from '../src/index.ts';

const FAILS = [
  "WebAssembly.compile(WASM).then(async () => { throw new Error('boom') });",
  "WebAssembly.compile(WASM).then(() => { throw new Error('boom') });",
  "WebAssembly.instantiate(WASM).then(() => { Promise.reject(new Error('boom')) });",
];
const PREFIXES = [
  '',
  'globalThis.__g = 1;',
  'var a = 1;',
  'var a = [1];',
  'var a = { b: 1 }, c = 2;',
];

describe('a rejection made in a V8 task and a V8 GC task (PR #486 round 6)', () => {
  it('every report arrives, whatever the heap’s phase', async () => {
    const codes = PREFIXES.flatMap((prefix) =>
      FAILS.map(
        (fail) =>
          `${prefix} setTimeout(() => {}, 100); const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]); ${fail}`,
      ),
    );
    const lost: string[] = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let run = next++; run < 600; run = next++) {
          const sandbox = await createSandbox();
          try {
            await sandbox.writeFile('p.js', codes[run % codes.length] ?? '');
            const { exitCode, stderr } = await sandbox.exec('p.js', { timeoutMs: 20_000 });
            if (exitCode !== 1 || !stderr.includes('boom')) lost.push(`${run} ${exitCode}`);
          } finally {
            await sandbox.destroy();
          }
        }
      }),
    );
    expect(lost).toEqual([]);
  }, 120_000);
});

/**
 * The same weak record, a rejection a listener makes: nothing may allocate between it and the epilogue's
 * read but the program. A tick scope closing with no tick queued allocated (ADR-0587 before its
 * fix: 6 of 80 runs of ~4000 rounds lost one, main 0 of 80).
 */
describe('a rejection made in an unhandledRejection listener, round after round (ADR-0587)', () => {
  it('every round is reported', async () => {
    const ROUNDS = 3000;
    const code = `let n = 0; process.on('unhandledRejection', () => { if (++n < ${ROUNDS}) Promise.reject(new Error('again')); else console.log(n); }); Promise.reject(new Error('first'));`;
    const lost: string[] = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let run = next++; run < 80; run = next++) {
          const sandbox = await createSandbox();
          try {
            await sandbox.writeFile('p.js', code);
            const { exitCode, stdout } = await sandbox.exec('p.js', { timeoutMs: 20_000 });
            if (exitCode !== 0 || stdout !== `${ROUNDS}\n`)
              lost.push(`${run} ${exitCode} ${stdout}`);
          } finally {
            await sandbox.destroy();
          }
        }
      }),
    );
    expect(lost).toEqual([]);
  }, 180_000);
});
