/**
 * The exit differential (PR #486 review round 2): every cell of
 * `packages/isolate-host/tests/exit-differential-cells.ts` (Node 24 strips its types)
 * on live Node and on one `@riftydev/isolate-host` build, in both lanes (`node -e` =
 * `runCode`, `node <file>` = a sandbox's `exec`). One build per process: the pool is a
 * process-wide singleton, so two builds imported together share one.
 *
 *   node --no-node-snapshot isolate-host-exit-differential-probe.mjs run <dist> > <out.jsonl>
 *   node isolate-host-exit-differential-probe.mjs compare <main.jsonl> <head.jsonl>
 *
 * `compare` prints the table (Markdown) and the summary: a cell where main = Node ≠ head
 * is a blocker.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [mode, a, b] = process.argv.slice(2);

function nodeRun(observe, code, lane) {
  if (lane === 'e') {
    const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 10_000 });
    return observe({ stdout: r.stdout, stderr: r.stderr, exitCode: r.status });
  }
  const dir = mkdtempSync(join(tmpdir(), 'exit-diff-'));
  try {
    writeFileSync(join(dir, 'p.js'), code);
    const r = spawnSync(process.execPath, ['p.js'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 10_000,
    });
    return observe({ stdout: r.stdout, stderr: r.stderr, exitCode: r.status });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function riftyRun(api, observe, code, lane) {
  const opts = { timeoutMs: 5000 };
  if (lane === 'e') {
    const r = await api.runCode(code, opts);
    return r.exitCode === null ? { termination: r.termination } : observe(r);
  }
  const sb = await api.createSandbox();
  try {
    await sb.writeFile('p.js', code);
    const r = await sb.exec('p.js', opts);
    return r.exitCode === null ? { termination: r.termination } : observe(r);
  } finally {
    await sb.destroy();
  }
}

if (mode === 'run') {
  const { cells, observe } = await import(
    '../../../../packages/isolate-host/tests/exit-differential-cells.ts'
  );
  const api = await import(pathToFileURL(join(resolve(a), 'index.js')).href);
  for (const { id, code } of cells())
    for (const lane of ['e', 'file'])
      console.log(
        JSON.stringify({
          id,
          lane,
          node: nodeRun(observe, code, lane),
          rifty: await riftyRun(api, observe, code, lane),
        }),
      );
  process.exit(0);
}

if (mode === 'compare') {
  const load = (f) =>
    new Map(
      readFileSync(f, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))
        .map((r) => [`${r.id} [${r.lane}]`, r]),
    );
  const main = load(a);
  const head = load(b);
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const cell = (r) =>
    'termination' in r
      ? r.termination
      : `${r.exitCode} ${JSON.stringify(r.stdout)}${r.stderr ? ` ${r.stderr}` : ''}`;
  const s = { cells: 0, mainEqNode: 0, headEqNode: 0, blockers: [], fixed: [], headDiffers: [] };
  const rows = ['| cell | Node | main | head |', '|---|---|---|---|'];
  for (const [key, h] of head) {
    const m = main.get(key);
    s.cells += 1;
    const mOk = same(m.rifty, h.node);
    const hOk = same(h.rifty, h.node);
    if (mOk) s.mainEqNode += 1;
    if (hOk) s.headEqNode += 1;
    if (mOk && !hOk) s.blockers.push(key);
    if (!mOk && hOk) s.fixed.push(key);
    if (!hOk) s.headDiffers.push(key);
    if (!(mOk && hOk))
      rows.push(
        `| \`${key}\` | ${cell(h.node)} | ${mOk ? '= Node' : cell(m.rifty)} | ${hOk ? '= Node' : cell(h.rifty)} |`,
      );
  }
  console.log(rows.join('\n'));
  console.log(JSON.stringify({ summary: s }));
}
