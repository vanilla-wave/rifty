// How often the worker retires: `node retire.mjs <isolate-host package> <artifact> <file> <n> [empty|runcode]`:
// n execs of one generator (or `runCode`) in a row over one sandbox, 60 ms apart; the worker pids seen, the run
// at which each new one appeared, and the largest worker's RSS 60 ms after a run, by tens.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [pkg, artifact, file, n] = process.argv.slice(2);
const { createSandbox, poolReruns, registerTemplate } = await import(join(pkg, 'dist/index.js'));
const kids = () =>
  readFileSync(`/proc/${process.pid}/task/${process.pid}/children`, 'utf8')
    .split(' ')
    .filter(Boolean);
const rss = (p) => {
  try {
    return (
      Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, 'utf8'))?.[1] ?? 0) / 1024
    );
  } catch {
    return 0;
  }
};
const sb = await createSandbox({ template: await registerTemplate(readFileSync(artifact)) });
await sb.writeFile(
  '/workspace/a.cjs',
  file === 'empty.cjs' ? '' : readFileSync(join(pkg, 'tests/fixtures/template', file)),
);
const seen = new Set();
const births = [];
const after = [];
const lat = [];
for (let i = 0; i < Number(n); i++) {
  const t = performance.now();
  const r = await sb.exec('/workspace/a.cjs', { args: ['out'] });
  lat.push(performance.now() - t);
  if (r.exitCode !== 0 || r.stateRefused || r.termination) throw new Error(JSON.stringify(r));
  await new Promise((x) => setTimeout(x, 60));
  const ks = kids();
  for (const k of ks)
    if (!seen.has(k)) {
      seen.add(k);
      births.push(i + 1);
    }
  after.push(Math.max(0, ...ks.map(rss)));
}
const sorted = [...lat].sort((a, b) => a - b);
console.log(
  `${file} ${n} runs: workers ${seen.size} (first run of each: ${births.join(' ')}), reruns ${poolReruns()}, latency median ${sorted[sorted.length >> 1].toFixed(0)} ms [${sorted[0].toFixed(0)}…${sorted.at(-1).toFixed(0)}]`,
);
console.log(
  `  worker RSS after a run, MiB (held template included), every tenth: ${after
    .filter((_, i) => i % 10 === 9)
    .map((x) => x.toFixed(0))
    .join(' ')}; largest ${Math.max(...after).toFixed(0)}`,
);
process.exit(0);
