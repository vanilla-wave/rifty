// multi.mjs <artifact> <K consumers> <B boxes each> <rounds> <file> [--ps] [--dist path]
// From the PR #500 external review (round 1), kept as run; ISO re-pointed at this checkout.
// Parent forks K consumer processes; each opens B sandboxes over the template, warms one round,
// then on 'go' runs R rounds of B execs at once. Optional --ps: the same ps sampler as measure-template.
import { execFile, fork } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const ISO =
  process.env.ISO ?? new URL('../../../../../../packages/isolate-host/', import.meta.url).pathname;
const argv = process.argv.slice(2);
const flag = (n) => {
  const i = argv.indexOf(n);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
};
const bool = (n) => {
  const i = argv.indexOf(n);
  if (i < 0) return false;
  argv.splice(i, 1);
  return true;
};
const dist = flag('--dist') ?? join(ISO, 'dist/index.js');
const ps = bool('--ps');
const [artifactPath, K, B, R, file = 'pdf.cjs'] = argv;
const med = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
if (process.send === undefined) {
  const kids = [];
  for (let i = 0; i < Number(K); i++)
    kids.push(
      fork(new URL(import.meta.url).pathname, [...process.argv.slice(2)], {
        execArgv: ['--expose-gc'],
      }),
    );
  await Promise.all(kids.map((k) => new Promise((r) => k.once('message', r))));
  const t0 = performance.now();
  for (const k of kids) k.send('go');
  const res = await Promise.all(kids.map((k) => new Promise((r) => k.once('message', r))));
  const took = performance.now() - t0;
  const lat = res.flatMap((r) => r.lat);
  const cpu = res.map((r) => r.cpuPerExec.toFixed(0)).join('/');
  const busy = res.map((r) => (r.busy * 100).toFixed(0)).join('/');
  const sorted = [...lat].sort((a, b) => a - b);
  console.log(
    `K ${K} × B ${B}, ${file}, R ${R}${ps ? ', ps sampler' : ''}, dist ${dist.split('/').pop()}: exec median ${med(lat).toFixed(0)} [${sorted[0].toFixed(0)}–${sorted[Math.ceil(0.95 * sorted.length) - 1].toFixed(0)}–${sorted.at(-1).toFixed(0)}, n ${lat.length}], lost ${res.reduce((s, r) => s + r.lost, 0)}, reruns ${res.reduce((s, r) => s + r.reruns, 0)}, wall ${took.toFixed(0)} ms, consumer main-thread CPU/exec ${cpu} ms, ELU ${busy} %, ps forks ${res.map((r) => r.psRuns).join('/')}`,
  );
  process.exit(0);
}
const { createSandbox, poolReruns, registerTemplate } = await import(dist);
const template = await registerTemplate(readFileSync(artifactPath));
const boxes = await Promise.all(
  Array.from({ length: Number(B) }, () => createSandbox({ template })),
);
const bytes = file === 'empty.cjs' ? '' : readFileSync(join(ISO, 'tests/fixtures/template', file));
const args = [`out.${file.slice(0, -4)}`];
for (const b of boxes) await b.writeFile(`/workspace/${file}`, bytes);
await Promise.all(boxes.map((b) => b.exec(file, { args })));
process.send('ready');
await new Promise((r) => process.once('message', r));
let psRuns = 0;
let sampling = false;
let sampler;
if (ps)
  sampler = setInterval(() => {
    if (sampling) return;
    sampling = true;
    psRuns++;
    execFile('ps', ['-A', '-o', 'ppid=,rss=,args='], () => {
      sampling = false;
    });
  }, 50);
const lat = [];
let lost = 0;
const r0 = poolReruns();
const elu = performance.eventLoopUtilization();
const c0 = process.threadCpuUsage();
for (let i = 0; i < Number(R); i++)
  await Promise.all(
    boxes.map(async (b) => {
      const t = performance.now();
      const r = await b.exec(file, { args });
      lat.push(performance.now() - t);
      if (r.exitCode !== 0 || r.stateRefused !== undefined || r.termination !== undefined) lost++;
    }),
  );
clearInterval(sampler);
const c = process.threadCpuUsage(c0);
process.send({
  lat,
  lost,
  reruns: poolReruns() - r0,
  cpuPerExec: (c.user + c.system) / 1000 / lat.length,
  busy: performance.eventLoopUtilization(elu).utilization,
  psRuns,
});
await Promise.all(boxes.map((b) => b.destroy()));
process.exit(0);
