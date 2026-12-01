import { fork } from 'node:child_process';
import { once } from 'node:events';
// Paired before/after of one machine moment (README here). `node pair.mjs <before pkg> <after pkg>
// <artifact> <out.jsonl>`: two consumers, one per build, alternating run by run; order flips each pair.
// RULE, fixed before any run: a pair = two adjacent runs of one row, one per build. It is KEPT iff the
// rest of the machine (Δ busy jiffies of /proc/stat − the CPU of this whole process tree) averaged
// within 1.0 core of each other over the two runs AND ≤ 4.0 cores in both. Every run is recorded. The run
// starts at load1 ≤ 3 (the caller); each record carries its own load1 (the runs' own work raises it).
// Worker figures are sampled from this process, not the consumer's: the 10 ms maximum of the RSS of one
// side's worker processes (their sum, and the largest one), and the worker pids first seen in the run.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [beforePkg, afterPkg, artifact, out, pairs = '14', pairs8 = '6'] = process.argv.slice(2);
const HZ = 100;
const busy = () => {
  const f = readFileSync('/proc/stat', 'utf8')
    .split('\n')[0]
    .trim()
    .split(/\s+/)
    .slice(1)
    .map(Number);
  return f[0] + f[1] + f[2] + f[5] + f[6] + f[7]; // user nice system irq softirq steal
};
const kids = (pid) => {
  try {
    return readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').split(' ').filter(Boolean);
  } catch {
    return [];
  }
};
/** utime + stime + cutime + cstime (reaped children included) of `pid` and every live descendant. */
const tree = (pid) => {
  let sum = 0;
  try {
    const s = readFileSync(`/proc/${pid}/stat`, 'utf8');
    sum = s
      .slice(s.lastIndexOf(')') + 2)
      .split(' ')
      .slice(11, 15)
      .map(Number)
      .reduce((a, b) => a + b, 0);
  } catch {
    return 0;
  }
  return sum + kids(pid).reduce((a, k) => a + tree(k), 0);
};
/** VmRSS of `pid` in MiB, 0 when it is gone. */
const rss = (pid) => {
  try {
    return (
      Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0) / 1024
    );
  } catch {
    return 0;
  }
};
const ask = (child, msg) =>
  new Promise((resolve, reject) => {
    const id = Math.random();
    const on = (m) => {
      if (m.id !== id) return;
      child.off('message', on);
      child.off('exit', dead);
      resolve(m);
    };
    const dead = () => reject(new Error('side died'));
    child.on('message', on);
    child.once('exit', dead);
    child.send({ ...msg, id });
  });
const side = async (pkg) => {
  const child = fork(fileURLToPath(new URL('./side.mjs', import.meta.url)), [pkg, artifact], {
    execArgv: ['--expose-gc'],
  });
  await once(child, 'message');
  return child;
};
const sides = { before: await side(beforePkg), after: await side(afterPkg) };
for (const s of Object.values(sides)) await ask(s, { op: 'prepare', n: 8 });
const known = { before: new Set(), after: new Set() };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function run(which, file, n) {
  await pause(150);
  const l0 = readFileSync('/proc/loadavg', 'utf8').split(' ')[0];
  const b0 = busy();
  const o0 = tree(process.pid);
  const t0 = performance.now();
  const workers = { sum: 0, max: 0, spawned: 0 };
  const look = () => {
    const pids = kids(sides[which].pid);
    for (const p of pids)
      if (!known[which].has(p)) {
        known[which].add(p);
        workers.spawned++;
      }
    const all = pids.map(rss);
    workers.sum = Math.max(
      workers.sum,
      all.reduce((a, b) => a + b, 0),
    );
    workers.max = Math.max(workers.max, 0, ...all);
  };
  const timer = setInterval(look, 10);
  const m = await ask(sides[which], { op: 'exec', file, n });
  clearInterval(timer);
  const secs = (performance.now() - t0) / 1000;
  const rest = ((busy() - b0) / HZ - (tree(process.pid) - o0) / HZ) / secs;
  return { which, file, n, load: Number(l0), rest, workers, ...m, id: undefined };
}
writeFileSync(out, '');
const row = async (name, file, n, pairs) => {
  for (let i = 0; i < pairs; i++) {
    const order = i % 2 === 0 ? ['before', 'after'] : ['after', 'before'];
    const runs = [];
    for (const w of order) runs.push(await run(w, file, n));
    const [a, b] = runs;
    const kept = Math.abs(a.rest - b.rest) <= 1.0 && a.rest <= 4.0 && b.rest <= 4.0;
    appendFileSync(out, `${JSON.stringify({ row: name, pair: i, kept, order, runs })}\n`);
  }
};
// Uncounted: each side warms its isolate's code and its sandboxes.
for (const w of ['before', 'after', 'before', 'after'])
  for (const f of ['empty.cjs', 'pdf.cjs', 'xlsx.cjs'])
    await ask(sides[w], { op: 'exec', file: f, n: 1 });
await row('empty', 'empty.cjs', 1, Number(pairs));
await row('pdf', 'pdf.cjs', 1, Number(pairs));
await row('xlsx', 'xlsx.cjs', 1, Number(pairs));
await row('pdf8', 'pdf.cjs', 8, Number(pairs8));
for (const s of Object.values(sides)) s.kill();
process.exit(0);
