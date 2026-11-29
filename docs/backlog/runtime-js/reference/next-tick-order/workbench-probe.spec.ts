// Throwaway (copied to tests/browser-unit/zz-ntprobe.spec.ts to run, never committed): every program
// N times on the COI Workbench, `node nt/<file>` from the shell (a kernel child). Writes NT_OUT.
// NT_PROTO=1: each under proto/run.cjs (candidate B emulation). NT_VIA=spawn: each through
// spawn-runner.cjs (a child_process.spawn child, as the node-file carrier). A program that writes
// witness.txt: removed before each run, read back after it by a later `node -e` (both paths).
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { bootOwner, closeOwner, execLine, gotoHarness, writeOwnerFile } from './fixtures.ts';

const dir = 'docs/backlog/runtime-js/reference/next-tick-order/programs';
const N = Number(process.env.NT_N ?? 10);

test('nextTick order probe (COI Workbench)', async ({ page }) => {
  test.setTimeout(1_800_000);
  await gotoHarness(page);
  await bootOwner(page, {
    workspaceId: 'bu-nt-probe',
    template: 'hidden-empty',
    persistence: 'ephemeral',
  });
  const tally: Record<string, Record<string, number>> = {};
  try {
    await writeOwnerFile(page, '/scratch/nt/package.json', '{}\n');
    const only = process.env.NT_ONLY?.split(',');
    const files = readdirSync(dir)
      .sort()
      .filter((f) => !only || only.includes(f));
    for (const f of files)
      await writeOwnerFile(page, `/scratch/nt/${f}`, readFileSync(join(dir, f), 'utf8'));
    for (const f of ['proto.cjs', 'run.cjs'])
      await writeOwnerFile(
        page,
        `/scratch/nt/proto/${f}`,
        readFileSync(join(dir, '../proto', f), 'utf8'),
      );
    await writeOwnerFile(
      page,
      '/scratch/nt/spawn-runner.cjs',
      readFileSync(join(dir, '../spawn-runner.cjs'), 'utf8'),
    );
    const proto =
      process.env.NT_PROTO === '1'
        ? 'nt/proto/run.cjs '
        : process.env.NT_VIA === 'spawn'
          ? 'nt/spawn-runner.cjs '
          : '';
    const fsLine = (code: string) => `node -e "${code}"`;
    for (const f of files) {
      tally[f] = {};
      for (let i = 0; i < N; i++) {
        const witness = readFileSync(join(dir, f), 'utf8').includes('witness.txt');
        if (witness)
          await execLine(page, fsLine("require('fs').rmSync('witness.txt', { force: true })"));
        const run = await execLine(page, `node ${proto}nt/${f}`);
        const lines = run.out.trim().split(/\r?\n/u);
        const key =
          run.exit === 0
            ? `${lines.join(',')} [exit 0]`
            : `[exit ${run.exit}] ${lines.slice(0, 4).join(' | ')}`;
        const w =
          witness && !proto.startsWith('nt/proto')
            ? ` w=${(await execLine(page, fsLine("const fs = require('fs'); process.stdout.write(fs.existsSync('witness.txt') ? fs.readFileSync('witness.txt', 'utf8') : 'absent')"))).out.trim()}`
            : '';
        tally[f][key + w] = (tally[f][key + w] ?? 0) + 1;
      }
      console.log(f, JSON.stringify(tally[f]));
    }
  } finally {
    if (process.env.NT_OUT) writeFileSync(process.env.NT_OUT, JSON.stringify(tally, null, 1));
    await closeOwner(page);
  }
  expect(Object.keys(tally).length).toBeGreaterThan(0);
});
