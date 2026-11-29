// Throwaway: one parity case per program and setup under cases/zz-ntprobe/ (never committed).
// usage: node gen-parity-probes.mjs REPO   then   pnpm test:parity zz-ntprobe/<kind>-<program>
// kind `cjs`: the runner's default in-process mode (Node's globals; process/timers required; no
//   'exit' event there, so each event prints as it happens).
// kind `eval`: `node -e` — a real kernel Worker with the production entry bootstrap + process install.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const repo = process.argv[2];
const progs = join(import.meta.dirname, 'programs');
const out = join(repo, 'tools/node-parity-runner/cases/zz-ntprobe');
mkdirSync(out, { recursive: true });
const pre =
  "const process = require('node:process'); const { setTimeout, setImmediate } = require('node:timers');\nconst log = (s) => console.log(s);\n";
const head = (src) => src.slice(src.indexOf('\n') + 1);
for (const f of readdirSync(progs).filter((f) => f.endsWith('.cjs'))) {
  const src = readFileSync(join(progs, f), 'utf8').replaceAll('__filename', "'.'");
  const name = f.replace(/\.cjs$/, '');
  const cjs = { code: pre + head(src) };
  const ev = {
    kind: 'node-cli-eval',
    code: '',
    cwd: '/',
    expectedPhysicalWorkers: 1,
    nodeCliEval: { sequential: [{ label: name, nodeArgv: ['-e', src] }] },
  };
  for (const [kind, c] of [
    ['cjs', cjs],
    ['eval', ev],
  ])
    writeFileSync(
      join(out, `${kind}-${name}.case.ts`),
      `import type { ParityCase } from '../../src/types.ts';\nconst c: ParityCase = ${JSON.stringify(c, null, 2)};\nexport default c;\n`,
    );
}
