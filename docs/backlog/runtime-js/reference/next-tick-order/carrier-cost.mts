// Throwaway: what the isolate's tick loop costs real programs. Each carrier `exec`'d N times in a fresh
// sandbox over its files (the tests' own fixtures and closures), wall time of `exec` alone, in the order
// given; run it once over main's `packages/isolate-host/dist`, once over the branch's.
// usage (repo root, after `pnpm --dir packages/isolate-host build`): pnpm exec tsx carrier-cost.mts REPO N
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [repo = '', n = '5'] = process.argv.slice(2);
const at = (p: string) => pathToFileURL(join(repo, 'packages/isolate-host', p)).href;
const { createSandbox } = await import(at('src/index.ts'));
const { GUEST_DIRS, MemoryFsSync, snapshotFs } = await import(at('src/codec.ts'));
const { CARRIER, workspace, programFile } = await import(at('tests/streams-scenario.ts'));
const { runOracle, outPath } = await import(at('tests/zlib-scenario.ts'));
const { closureFiles } = await import(at('tests/closure-files.ts'));
const { readFileSync } = await import('node:fs');

const MAX = 256 * 2 ** 20;
function snapshotOf(files: Map<string, Uint8Array>): Uint8Array {
  const fs = new MemoryFsSync();
  for (const dir of GUEST_DIRS) fs.mkdirSync(dir, { recursive: true });
  for (const [rel, data] of files) {
    const path = `/workspace/${rel}`;
    fs.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
    fs.writeFileSync(path, data);
  }
  return snapshotFs(fs, { template: null, maxBytes: MAX });
}
interface Case {
  readonly name: string;
  readonly files: Map<string, Uint8Array>;
  readonly main: string;
  readonly args: readonly string[];
}
const cases: Case[] = [];
for (const p of CARRIER)
  cases.push({ name: p.id, files: workspace(p), main: programFile(p), args: [] });
for (const [id, { step, files }] of runOracle())
  cases.push({ name: `zlib-${id}`, files, main: step.program, args: [outPath(step)] });
const exceljs = closureFiles(
  'exceljs',
  realpathSync(join(repo, 'packages/isolate-host/node_modules/exceljs')),
);
for (const f of ['xlsx-write.cjs', 'stream-write.cjs', 'csv-write.cjs', 'main-load.cjs']) {
  const files = new Map(exceljs);
  files.set(f, readFileSync(join(repo, 'packages/isolate-host/tests/fixtures/xlsx', f)));
  cases.push({ name: `exceljs-${f}`, files, main: f, args: ['out.bin'] });
}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
for (const c of cases) {
  const ms: number[] = [];
  let line = '';
  for (let i = 0; i < Number(n); i++) {
    const sb = await createSandbox({ snapshot: snapshotOf(c.files), maxFsBytes: MAX });
    try {
      const t = performance.now();
      const r = await sb.exec(c.main, {
        args: [...c.args],
        timeoutMs: 120_000,
        memoryLimitMb: 512,
      });
      ms.push(performance.now() - t);
      line = `exit ${r.exitCode}${r.termination ? ` ${r.termination}` : ''}`;
    } finally {
      await sb.destroy();
    }
  }
  console.log(
    `${c.name}\tmedian ${median(ms).toFixed(0)} ms\t[${ms.map((x) => x.toFixed(0)).join(' ')}]\t${line}`,
  );
}
process.exit(0);
