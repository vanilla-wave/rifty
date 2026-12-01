import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { it } from 'vitest';
import { createSandbox } from '../src/index.ts';
import { stderrWithoutFrames } from '../../../tests/integration/node-streams-differential/compare.ts';
const repo = join(import.meta.dirname, '../../..');
const FIX = join(import.meta.dirname, 'fixtures/streams-scenario'), LOCAL = join(repo, 'tests/integration/node-streams-differential/programs'), CASES = join(repo, 'tools/node-parity-runner/cases');
it('triage', { timeout: 1_400_000 }, async () => {
  const items: { id: string; files: Record<string, string>; entry: string; args: string[] }[] = [];
  for (const f of readdirSync(FIX)) if (/^(m|w1|b1).*\.cjs$/.test(f)) items.push({ id: f, files: { [f]: readFileSync(join(FIX, f), 'utf8') }, entry: f, args: [] });
  for (const f of readdirSync(LOCAL)) if (f.endsWith('.cjs')) {
    const src = readFileSync(join(LOCAL, f), 'utf8');
    if (/^(p1|p5|t1)/.test(f)) for (const r of spawnSync(process.execPath, [join(LOCAL, f), '--list'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)) items.push({ id: `${f}: ${r}`, files: { [f]: src }, entry: f, args: [`--only=${r}`] });
    else items.push({ id: f, files: { [f]: src }, entry: f, args: [] });
  }
  for (const d of ['stream']) for (const f of readdirSync(join(CASES, d))) if (f.endsWith('.case.ts')) {
    const c = (await import(pathToFileURL(join(CASES, d, f)).href)).default;
    if ((c.kind ?? 'cjs') !== 'cjs') { items.push({ id: `SKIP ${f} ${c.kind}`, files: {}, entry: '', args: [] }); continue; }
    items.push({ id: `case ${f}`, files: { ...(c.setup?.files ?? {}), 'main.cjs': c.code }, entry: 'main.cjs', args: [] });
  }
  const only = process.env.ZZ_ONLY ? new RegExp(process.env.ZZ_ONLY) : null;
  const out: unknown[] = [];
  let i = 0; const todo = items.filter((x) => !only || only.test(x.id));
  await Promise.all(Array.from({ length: 4 }, async () => { for (let k = i++; k < todo.length; k = i++) { const x = todo[k]!; if (!x.entry) { out.push({ id: x.id }); continue; }
    const dir = mkdtempSync(join(tmpdir(), 'zz-'));
    const sb = await createSandbox();
    for (const [n, t] of Object.entries(x.files)) { const rel = n.replace(/^\/+/, ''); mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), t); await sb.writeFile(`/workspace/${rel}`, t); }
    const n = spawnSync(process.execPath, [x.entry, ...x.args], { cwd: dir, encoding: 'utf8', timeout: 60_000, env: {} });
    const r = await sb.exec(x.entry, { args: x.args, timeoutMs: 60_000 });
    await sb.destroy();
    const N = { exit: n.status, stdout: n.stdout.split('\n'), stderr: stderrWithoutFrames(n.stderr) }, R = { exit: r.exitCode, stdout: r.stdout.split('\n'), stderr: stderrWithoutFrames(r.stderr), term: r.termination };
    const diff: unknown[] = []; if (N.exit !== R.exit) diff.push(['exit', N.exit, R.exit, R.term]); if (N.stderr !== R.stderr) diff.push(['stderr', N.stderr.slice(0, 700), R.stderr.slice(0, 700)]);
    const len = Math.max(N.stdout.length, R.stdout.length); for (let j = 0; j < len; j++) if (N.stdout[j] !== R.stdout[j]) diff.push([N.stdout[j], R.stdout[j]]);
    out.push({ id: x.id, rows: N.stdout.length - 1, diff });
  } }));
  writeFileSync(process.env.ZZ_OUT!, JSON.stringify(out, null, 1));
});
