// Throwaway (copied to tests/no-coi/zz-ntprobe.spec.ts to run, never committed): every program N times
// on the no-COI SDK (`createSandbox`, `project.run('node <file>')`). Writes NT_OUT.
// NT_PROTO=1: each under proto/run.cjs (candidate B emulation). A program that writes witness.txt:
// removed before each run, read back after it; every key carries the completion's `status`, `worker` and `error`.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures/test.ts';

const dir = 'docs/backlog/runtime-js/reference/next-tick-order/programs';
const N = Number(process.env.NT_N ?? 10);
const root = process.cwd().replaceAll('\\', '/');

test('nextTick order probe (no-COI SDK)', async ({ page }) => {
  test.setTimeout(1_800_000);
  // The Worker and child rows last: a run that breaks the sandbox must not take later rows with it.
  // replaced-promise breaks the shared no-COI realm for every later command (distribution/no-coi-node-process-realm).
  const last = (f: string) => (/^(in-(worker|child)|replaced-promise)/u.test(f) ? 1 : 0);
  const only = process.env.NT_ONLY?.split(',');
  const files = readdirSync(dir)
    .filter((f) => !only || only.includes(f))
    .sort((a, b) => last(a) - last(b) || a.localeCompare(b))
    .map((f) => [f, readFileSync(join(dir, f), 'utf8')]);
  const protoFiles = ['proto.cjs', 'run.cjs'].map((f) => [
    f,
    readFileSync(join(dir, '../proto', f), 'utf8'),
  ]);
  const proto = process.env.NT_PROTO === '1' ? 'proto/run.cjs ' : '';
  await page.goto('/no-coi-harness.html');
  const tally = await page.evaluate(
    async ({ root, files, N, protoFiles, proto }) => {
      const { createSandbox } = await import(`/@fs${root}/packages/rifty/src/index.ts`);
      const sandbox = await createSandbox({
        requireCrossOriginIsolation: false,
        skipServiceWorker: true,
        toolchain: {
          workerUrl: `/@fs${root}/packages/workbench/src/workers/no-coi-toolchain-worker.ts`,
        },
      });
      const out: Record<string, Record<string, number>> = {};
      try {
        for (const [f, src] of files) await sandbox.fs.writeFile(`/nt/${f}`, src);
        await sandbox.fs.writeFile('/nt/package.json', '{}\n');
        for (const [f, src] of protoFiles) await sandbox.fs.writeFile(`/nt/proto/${f}`, src);
        const project = sandbox.project({ root: '/nt' });
        for (const [f, src] of files) {
          out[f] = {};
          const witness = src.includes('witness.txt');
          for (let i = 0; i < N; i++) {
            if (witness) await sandbox.fs.rm('/nt/witness.txt').catch(() => {});
            const done = await project.run(`node ${proto}${f}`).completion;
            const w = witness
              ? ` w=${await sandbox.fs.readFile('/nt/witness.txt', 'utf8').catch(() => 'absent')}`
              : '';
            const err =
              done.exitCode === 0
                ? ''
                : ` stderr: ${done.stderr.trim().split('\n').slice(0, 3).join(' | ')}`;
            const key = `${done.stdout.trim().split('\n').join(',')} [exit ${done.exitCode} status ${done.status} worker ${done.worker}${done.error ? ` error ${(done.error as { code?: string }).code}: ${(done.error as { message?: string }).message}` : ''}]${w}${err}`;
            out[f][key] = (out[f][key] ?? 0) + 1;
          }
        }
      } finally {
        sandbox.dispose();
      }
      return out;
    },
    { root, files, N, protoFiles, proto },
  );
  for (const [f, t] of Object.entries(tally)) console.log(f, JSON.stringify(t));
  if (process.env.NT_OUT) writeFileSync(process.env.NT_OUT, JSON.stringify(tally, null, 1));
  expect(Object.keys(tally).length).toBeGreaterThan(0);
});
