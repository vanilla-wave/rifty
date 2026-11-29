// Throwaway: one parity case per fixture program and setup under cases/zz-ntprobe/ (never committed),
// built as the committed carrier builds them (`tests/browser-unit/fixtures/next-tick-order-programs.ts`).
// usage: node gen-parity-probes.mjs REPO   then   inproc-loop.sh REPO N [cjs-<p> | eval-<p> …]
// kind `cjs`: the runner's default in-process mode (Node's globals; rifty's process/timers required;
//   no 'exit' event there, so each value prints at once).
// kind `eval`: `node -e` — a real kernel Worker with the production entry bootstrap + process install.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const repo = process.argv[2];
const { nextTickOrderPrograms, nextTickSource } = await import(
  pathToFileURL(join(repo, 'tests/browser-unit/fixtures/next-tick-order-programs.ts')).href
);
const out = join(repo, 'tools/node-parity-runner/cases/zz-ntprobe');
mkdirSync(out, { recursive: true });
const pre =
  "const process = require('node:process'); const { setTimeout, setImmediate } = require('node:timers');\nconst log = (s) => console.log(s);\n";
for (const p of nextTickOrderPrograms) {
  const cjs = { code: pre + p.body };
  const ev = {
    kind: 'node-cli-eval',
    code: '',
    cwd: '/',
    expectedPhysicalWorkers: 1,
    nodeCliEval: { sequential: [{ label: p.name, nodeArgv: ['-e', nextTickSource(p)] }] },
  };
  // A witness row's guest writes fail the `node -e` harness's VFS audit unless pinned: the
  // committed carrier pins them (`EVAL_EXIT_ROWS`), so the probe makes only its `cjs` case.
  for (const [kind, c] of [['cjs', cjs], ...(p.nodeWitness === undefined ? [['eval', ev]] : [])])
    writeFileSync(
      join(out, `${kind}-${p.name}.case.ts`),
      `import type { ParityCase } from '../../src/types.ts';\nconst c: ParityCase = ${JSON.stringify(c, null, 2)};\nexport default c;\n`,
    );
}
