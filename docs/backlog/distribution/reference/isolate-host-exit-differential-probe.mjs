/**
 * The exit differential (PR #486 review round 2): every cell of
 * `packages/isolate-host/tests/exit-differential-cells.ts` (Node 24 strips its types)
 * on live Node and on one `@riftydev/isolate-host` build, in both lanes (`node -e` =
 * `runCode`, `node <file>` = a sandbox's `exec`). One build per process: the pool is a
 * process-wide singleton, so two builds imported together share one.
 *
 *   node --no-node-snapshot isolate-host-exit-differential-probe.mjs run <dist> > <out.jsonl>
 *   node isolate-host-exit-differential-probe.mjs compare <main.jsonl> <head.jsonl>
 *   node --no-node-snapshot isolate-host-exit-differential-probe.mjs before <main dist> > packages/isolate-host/tests/streams-before-exit-main.json
 *
 * `compare` prints the table (Markdown) and the summary: a sink of a cell where
 * main = Node ≠ head is a blocker.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [mode, a, b] = process.argv.slice(2);

if (mode === 'run') {
  const { cells, runNode, runRifty } = await import(
    '../../../../packages/isolate-host/tests/exit-differential-cells.ts'
  );
  const api = await import(pathToFileURL(join(resolve(a), 'index.js')).href);
  for (const { id, code, fullStderr, lanes = ['e', 'file'] } of cells())
    for (const lane of lanes)
      console.log(
        JSON.stringify({
          id,
          lane,
          node: runNode(code, lane, fullStderr),
          rifty: await runRifty(api, code, lane, fullStderr),
        }),
      );
  process.exit(0);
}

if (mode === 'before') {
  const { runBeforeExit } = await import(
    '../../../../packages/isolate-host/tests/streams-before-exit.ts'
  );
  const api = await import(pathToFileURL(join(resolve(a), 'index.js')).href);
  const column = await runBeforeExit(api);
  console.log(
    JSON.stringify(
      Object.fromEntries(
        Object.keys(column)
          .sort()
          .map((id) => [id, column[id]]),
      ),
      null,
      1,
    ),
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
      : `${r.exitCode} ${JSON.stringify(r.stdout)}${r.stderr ? ` ${r.stderr}` : ''}${r.files ? ` files ${JSON.stringify(r.files)}` : ''}`;
  const s = { cells: 0, mainEqNode: 0, headEqNode: 0, blockers: [], fixed: [], headDiffers: [] };
  const rows = ['| cell | Node | main | head |', '|---|---|---|---|'];
  for (const [key, h] of head) {
    const m = main.get(key);
    s.cells += 1;
    const mOk = same(m.rifty, h.node);
    const hOk = same(h.rifty, h.node);
    if (mOk) s.mainEqNode += 1;
    if (hOk) s.headEqNode += 1;
    // Per sink: a sink `main` has as Node and head does not is a blocker, whatever the rest.
    for (const sink of ['stdout', 'stderr', 'exitCode', 'files', 'termination'])
      if (same(m.rifty[sink], h.node[sink]) && !same(h.rifty[sink], h.node[sink]))
        s.blockers.push(`${key} ${sink}`);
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
