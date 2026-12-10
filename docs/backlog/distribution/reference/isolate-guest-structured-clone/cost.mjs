// Cost of a candidate: clone throughput (1 MiB / 16 MiB, bytes and an object graph) in the guest vs
// live Node, and warm `runCode('1')` with the prelude evaluated before vs without (alternating).
//   node <dir>/cost.mjs [--candidate v8-port] [--rounds 40]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preludeOf } from './prelude.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../../../..');
const opt = (n, d) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : d);
const candidate = opt('--candidate', 'v8-port');
const rounds = Number(opt('--rounds', '40'));

const bench = String.raw`
const SC = globalThis.__probeSC || structuredClone;
const graph = (mib) => {
  const out = [];
  for (let i = 0, size = 0; size < mib * 2 ** 20; i++) {
    const o = { id: i, name: 'item-' + i, ok: i % 2 === 0, tags: ['a', 'b' + i], at: { x: i / 3, y: -i } };
    out.push(o);
    size += JSON.stringify(o).length;
  }
  return out;
};
const time = (v, n) => {
  SC(v);
  const t = [];
  for (let i = 0; i < n; i++) { const s = performance.now(); SC(v); t.push(performance.now() - s); }
  t.sort((a, b) => a - b);
  return +t[t.length >> 1].toFixed(2);
};
const rows = {
  'bytes 1 MiB': time(new ArrayBuffer(2 ** 20), 9),
  'bytes 16 MiB': time(new ArrayBuffer(16 * 2 ** 20), 5),
  'graph 1 MiB': time(graph(1), 9),
  'graph 16 MiB': time(graph(16), 3),
};
console.log(JSON.stringify(rows));
`;
const dir = mkdtempSync(join(tmpdir(), 'sc-cost-'));
writeFileSync(join(dir, 'b.cjs'), bench);
const node = spawnSync(process.execPath, ['b.cjs'], { cwd: dir, env: {}, encoding: 'utf8' });
rmSync(dir, { recursive: true });
if (node.status !== 0) throw new Error(node.stderr);

const prelude = await preludeOf(candidate);
const { createSandbox, runCode } = await import(
  pathToFileURL(join(root, 'packages/isolate-host/dist/index.js')).href
);
const sb = await createSandbox();
await sb.writeFile('b.cjs', `${prelude}\n${bench}`);
const guest = await sb.exec('b.cjs', { timeoutMs: 600_000, memoryLimitMb: 1024 });
await sb.destroy();
if (guest.exitCode !== 0) throw new Error(guest.stderr);

const warm = { base: [], prelude: [] };
await runCode('1');
for (let i = 0; i < rounds; i++) {
  for (const [k, code] of [
    ['base', '1'],
    ['prelude', `${prelude}\n1`],
  ]) {
    const s = performance.now();
    const r = await runCode(code);
    if (r.exitCode !== 0) throw new Error(r.stderr);
    warm[k].push(performance.now() - s);
  }
}
const median = (a) => +[...a].sort((x, y) => x - y)[a.length >> 1].toFixed(2);
console.log(
  JSON.stringify(
    {
      candidate,
      medianMs: { node: JSON.parse(node.stdout), guest: JSON.parse(guest.stdout) },
      warmRunCode: { rounds, base: median(warm.base), prelude: median(warm.prelude) },
    },
    null,
    1,
  ),
);
process.exit(0);
