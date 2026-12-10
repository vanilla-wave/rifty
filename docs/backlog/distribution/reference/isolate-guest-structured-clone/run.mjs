// Runs the generated structuredClone matrix in live Node and in the isolate guest (sandbox `exec`),
// optionally with a candidate implementation installed first, and lists the rows that differ.
// From the repo root after `pnpm --filter @riftydev/isolate-host build`:
//   node <dir>/run.mjs [--candidate <name>] [--node-runs n] [--busy] [--node-only] [--only <id prefix>] [--json out]
// <name>: a file `candidates/<name>.cjs` evaluated before the matrix (it sets `__probeSC`/`__probeWT`);
// `--candidate native` = the guest's own globals (today: the ceiling).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preludeOf } from './prelude.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../../../..');
const require = createRequire(import.meta.url);
const {
  cases,
  program,
} = require('../../../../../packages/isolate-host/tests/fixtures/structured-clone/matrix.cjs');

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i < 0 ? dflt : argv[i + 1];
};
const candidate = opt('--candidate', 'native');
const nodeRuns = Number(opt('--node-runs', '3'));
const only = opt('--only', '');
const jsonOut = opt('--json');
const busy = argv.includes('--busy');
const nodeOnly = argv.includes('--node-only'); // Node's stability alone, no guest

const list = cases().filter((c) => c.id.startsWith(only));
const src = program(list);
// Declared mask: a thrown DOMException's own keys (Node `stack`; the guest's `DOMException` also has
// an own `message`) — item `distribution/isolate-guest-domexception-node-shape`, one pinned row there.
const mask = (rec) => {
  // biome-ignore lint/performance/noDelete: the key must leave the record, not hold undefined
  if (rec.error?.kind === 'DOMException') delete rec.error.ownKeys;
  return rec;
};
const parse = (out) =>
  new Map(
    out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [id, rec] = JSON.parse(l);
        return [id, JSON.stringify(mask(rec))];
      }),
  );

const dir = mkdtempSync(join(tmpdir(), 'sc-probe-'));
writeFileSync(join(dir, 'p.cjs'), src);
let busyChild;
if (busy) busyChild = spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore' });
const nodeOuts = [];
for (let i = 0; i < nodeRuns; i++) {
  const r = spawnSync(process.execPath, [join(dir, 'p.cjs')], {
    cwd: dir,
    env: {},
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  if (r.status !== 0 || r.stderr) throw new Error(`node run ${i}: exit ${r.status} ${r.stderr}`);
  nodeOuts.push(r.stdout);
}
busyChild?.kill();
rmSync(dir, { recursive: true, force: true });
const node = parse(nodeOuts[0]);
const unstable = [];
for (const out of nodeOuts.slice(1)) {
  for (const [id, rec] of parse(out))
    if (node.get(id) !== rec && !unstable.includes(id)) unstable.push(id);
}
if (nodeOnly) {
  console.log(JSON.stringify({ rows: node.size, nodeRuns, busy, unstable }, null, 1));
  process.exit(unstable.length === 0 ? 0 : 1);
}

const { createSandbox } = await import(
  pathToFileURL(join(root, 'packages/isolate-host/dist/index.js')).href
);
const prelude = await preludeOf(candidate);
const sb = await createSandbox();
let guestRun;
const t0 = performance.now();
try {
  // the program's own directive stays first: the guest runs the same strict program as Node
  await sb.writeFile('p.cjs', `'use strict';\n${prelude}\n${src}`);
  guestRun = await sb.exec('p.cjs', {
    timeoutMs: 600_000,
    memoryLimitMb: 1024,
    maxOutputBytes: 256 * 2 ** 20,
  });
} finally {
  await sb.destroy();
}
const guestMs = performance.now() - t0;
const guest = parse(guestRun.stdout);
const diffs = [];
for (const [id, rec] of node) {
  if (unstable.includes(id)) continue;
  const g = guest.get(id);
  if (g !== rec) diffs.push({ id, node: rec, guest: g ?? null });
}
const byAxis = {};
for (const [id] of node) {
  const axis = id.split('/')[0];
  byAxis[axis] ??= { rows: 0, differ: 0 };
  byAxis[axis].rows++;
}
for (const d of diffs) byAxis[d.id.split('/')[0]].differ++;
const summary = {
  candidate,
  rows: node.size,
  nodeRuns,
  busy,
  unstable,
  differ: diffs.length,
  byAxis,
  guestExit: guestRun.exitCode,
  guestStderr: guestRun.stderr.slice(0, 2000),
  guestMs: Math.round(guestMs),
};
console.log(JSON.stringify(summary, null, 1));
for (const d of diffs.slice(0, Number(opt('--show', '20')))) {
  console.log(
    `\n${d.id}\n  node : ${d.node.slice(0, 600)}\n  guest: ${String(d.guest).slice(0, 600)}`,
  );
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ summary, diffs }, null, 1));
