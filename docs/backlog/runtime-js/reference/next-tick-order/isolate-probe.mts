// Throwaway: every program through the isolate host — `runCode(source)` (`node -e`) and a sandbox's
// `exec('main.<ext>')` — N runs each. Needs `pnpm --dir packages/isolate-host build` first.
// usage: pnpm exec tsx isolate-probe.mts REPO N [program file...]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [repo = '', n = '10', ...only] = process.argv.slice(2);
const { runCode, createSandbox } = await import(
  pathToFileURL(join(repo, 'packages/isolate-host/src/index.ts')).href
);
const dir = join(import.meta.dirname, 'programs');
const files = only.length ? only : readdirSync(dir).sort();
const line = (r: { stdout: string; exitCode: number | null }) =>
  `${r.stdout.trim().split('\n').join(',')} [exit ${r.exitCode}]`;
const tally = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const sandbox = await createSandbox();
for (const f of files) {
  const src = readFileSync(join(dir, f), 'utf8');
  const viaRun = new Map<string, number>();
  const viaExec = new Map<string, number>();
  for (let i = 0; i < Number(n); i++) {
    if (!f.endsWith('.mjs'))
      tally(viaRun, line(await runCode(src.replaceAll('__filename', "'.'"))));
    const main = f.endsWith('.mjs') ? 'main.mjs' : 'main.cjs';
    await sandbox.writeFile(`/workspace/${main}`, src);
    tally(viaExec, line(await sandbox.exec(main)));
  }
  for (const [via, m] of [
    ['runCode', viaRun],
    ['exec', viaExec],
  ] as const)
    for (const [k, c] of m) console.log(`${f}\t${via}\t${c}\t${k}`);
}
await sandbox.destroy();
process.exit(0);
