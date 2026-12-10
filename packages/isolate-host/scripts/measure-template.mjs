#!/usr/bin/env node
/**
 * Cost of a sandbox over a template (README §Sandbox template), through the public API only. From the
 * package directory after `pnpm run build`:
 *
 *   node --expose-gc scripts/measure-template.mjs <artifact> [generators dir]
 *
 * `<artifact>`: a `produceDependencySnapshot` artifact; the generators dir holds `<kind>.cjs`
 * files run as `node <file> out.<kind>` (default: `tests/fixtures/template`, the four
 * libraries' generators). Each timed row: median, then [min–p95–max] over `--n` samples (default
 * 5); the smallest `memoryLimitMb` by 4 MiB bisection (`--no-least` skips it).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv.splice(i, 2)[1];
};
// `--repeat N --limits a,b,…`: instead of the table, N runs of each file at each `memoryLimitMb`,
// counting the runs that did not keep their files (the reliable limit, not one bisection).
const repeat = Number(flag('--repeat') ?? 0);
// `--concurrent N [--rounds R]`: N sandboxes run pdf.cjs at once, R rounds (10): latency, reruns
// (`poolReruns`) and the workers' RSS.
const concurrent = Number(flag('--concurrent') ?? 0);
const rounds = Number(flag('--rounds') ?? 10);
// `--file F`: the file the concurrent runs exec (default pdf.cjs; `empty.cjs` is an empty file).
const concurrentFile = flag('--file') ?? 'pdf.cjs';
// `--host-call`: each concurrent run first calls one host function (ADR-0591: alone on its worker),
// then runs the file as without it.
const hostCall =
  argv.includes('--host-call') && argv.splice(argv.indexOf('--host-call'), 1).length === 1;
const n = Number(flag('--n') ?? 5);
/** `--x` given: removed from `argv`. */
const bool = (name) => argv.includes(name) && argv.splice(argv.indexOf(name), 1).length === 1;
const noLeast = bool('--no-least');
// `--no-sampler`: no RSS sampling during the rounds (its own cost, paired; or no /proc).
const noSampler = bool('--no-sampler');
// `--phases`: under the `scripts/exec-phases/consumer.mjs` preload, where each concurrent `exec`'s
// time goes (its events in the preload's dir; the breakdown printed).
const phases = bool('--phases');
const probe = globalThis.__riftyPhases;
if (phases && probe === undefined) throw new Error('--phases needs the exec-phases preload');
// `default` (0): no `memoryLimitMb`, the sandbox's own default.
const limits = (flag('--limits') ?? '')
  .split(',')
  .filter(Boolean)
  .map((l) => (l === 'default' ? 0 : Number(l)));
const [artifactPath, gens = fileURLToPath(new URL('../tests/fixtures/template', import.meta.url))] =
  argv;
if (artifactPath === undefined)
  throw new Error('usage: measure-template.mjs <artifact> [generators dir]');
if (typeof gc !== 'function') throw new Error('run with node --expose-gc');
const { createSandbox, poolReruns, registerTemplate } = await import('../dist/index.js');
const MiB = 2 ** 20;
const sorted = (xs) => [...xs].sort((a, b) => a - b);
const median = (xs) => {
  const s = sorted(xs);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
/** Nearest-rank p95. */
const p95 = (xs) => sorted(xs)[Math.ceil(0.95 * xs.length) - 1];
const spread = (xs) =>
  `${ms(median(xs))} [${ms(Math.min(...xs))}–${ms(p95(xs))}–${ms(Math.max(...xs))}, n ${xs.length}]`;
const time = async (fn) => {
  const t = performance.now();
  await fn();
  return performance.now() - t;
};
const ms = (x) => `${x.toFixed(x < 10 ? 2 : 0)} ms`;
const rows = [];
const row = (what, value) => {
  rows.push([what, value]);
  console.log(`${what}: ${value}`);
};

const artifact = readFileSync(artifactPath);
row('artifact', `${(artifact.byteLength / MiB).toFixed(1)} MiB`);
let template;
row(
  '`registerTemplate` (decode, first)',
  ms(
    await time(async () => {
      template = await registerTemplate(artifact);
    }),
  ),
);
row('`registerTemplate` again (same bytes)', ms(await time(() => registerTemplate(artifact))));
// Every option at its default: `maxFsBytes` 64 MiB of the agent's own files, the template on top.
const open = () => createSandbox({ template });
const creates = [];
for (let i = 0; i < n; i++) {
  let sb;
  creates.push(
    await time(async () => {
      sb = await open();
    }),
  );
  await sb.destroy();
}
row('`createSandbox({ template })`', spread(creates));

// Idle memory per sandbox: heap + ArrayBuffers over a settled idle level, 4 sandboxes.
const settle = async () => {
  for (let i = 0; i < 4; i++) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};
await settle();
const mem = () => {
  const m = process.memoryUsage();
  return m.heapUsed + m.arrayBuffers;
};
const base = mem();
const idle = [];
for (let i = 0; i < 4; i++) idle.push(await open());
await settle();
row('idle sandbox, your process', `${((mem() - base) / 4 / MiB).toFixed(1)} MiB`);
await Promise.all(idle.map((s) => s.destroy()));

if (concurrent > 0) {
  // Read from /proc, synchronously: the earlier `ps -A` every 50 ms forked from
  // this process, each fork taking its thread in proportion to its RSS (PR #500 review) — the
  // thread the concurrent runs measure. No `children` file (not Linux): RSS is not sampled.
  const childrenFile = `/proc/${process.pid}/task/${process.pid}/children`;
  const sampled = !noSampler && existsSync(childrenFile);
  /** Every worker seen while sampling: how many the rounds spawned. */
  const seen = new Set();
  const workersRss = () => {
    let kb = 0;
    const children = readFileSync(childrenFile, 'utf8');
    for (const pid of children.split(' ').filter(Boolean)) {
      try {
        if (!readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('child.js')) continue;
        seen.add(pid);
        kb += Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0);
      } catch {
        // Exited between the listing and the read.
      }
    }
    return kb / 1024;
  };
  const boxes = await Promise.all(Array.from({ length: concurrent }, () => open()));
  const file = concurrentFile;
  const bytes = file === 'empty.cjs' ? '' : readFileSync(join(gens, file));
  const args = [`out.${file.slice(0, -4)}`];
  for (const b of boxes) await b.writeFile(`/workspace/${file}`, bytes);
  const target = hostCall ? `call-${file}` : file;
  if (hostCall)
    for (const b of boxes)
      await b.writeFile(
        `/workspace/${target}`,
        `require('rifty:host').ping(1).then(() => require('./${file}'));`,
      );
  const options = { args, ...(hostCall ? { hostFunctions: { ping: (v) => v } } : {}) };
  const exec = (b) => b.exec(target, options);
  // One round first, not counted: the workers' spawn and their first compile of the bundle.
  await Promise.all(boxes.map((b) => exec(b)));
  if (sampled) workersRss();
  const warm = seen.size;
  let peakRss = 0;
  let peakOwn = 0;
  const sampler = !sampled
    ? undefined
    : setInterval(() => {
        peakOwn = Math.max(peakOwn, process.memoryUsage.rss());
        peakRss = Math.max(peakRss, workersRss());
      }, 50);
  const lat = [];
  let lost = 0;
  const rerunsBefore = poolReruns();
  const elu = performance.eventLoopUtilization();
  const cpu0 = process.threadCpuUsage();
  const t0 = performance.now();
  const from = probe?.events.length ?? 0;
  let k = 0;
  for (let round = 0; round < rounds; round++)
    await Promise.all(
      boxes.map(async (b) => {
        const id = k++;
        probe?.emit(undefined, 'exec', { k: id });
        const t = performance.now();
        const r = await exec(b);
        lat.push(performance.now() - t);
        probe?.emit(undefined, 'done', { k: id });
        if (r.exitCode !== 0 || r.stateRefused !== undefined || r.termination !== undefined) lost++;
      }),
    );
  clearInterval(sampler);
  const busy = performance.eventLoopUtilization(elu).utilization;
  const took = performance.now() - t0;
  const cpu = process.threadCpuUsage(cpu0);
  const ownCpu = (cpu.user + cpu.system) / 1000;
  const reruns = poolReruns() - rerunsBefore;
  console.log(
    `${concurrent} at once, ${target}${hostCall ? ' (one host call)' : ''}, ${rounds} rounds: exec ${spread(lat)}, ${sampled ? `workers ${warm} after the warm-up round, ${seen.size} seen in all, ` : ''} lost ${lost}/${lat.length}, reruns ${reruns}/${lat.length}, ${!sampled ? 'RSS not sampled' : `workers' RSS peak ${peakRss.toFixed(0)} MiB, your RSS peak ${(peakOwn / MiB).toFixed(0)} MiB`}, your event loop busy ${(busy * 100).toFixed(0)} %, rounds ${ms(took)}, your main thread's CPU ${ms(ownCpu / lat.length)} per exec`,
  );
  await Promise.all(boxes.map((b) => b.destroy()));
  if (phases) {
    const { breakdown } = await import('./exec-phases/breakdown.mjs');
    console.log(breakdown(probe.events.slice(from), probe.rx, probe.dir));
  }
  process.exit(0);
}

const sb = await open();
if (repeat > 0) {
  await sb.writeFile('/workspace/empty.cjs', '');
  const files = readdirSync(gens).filter((n) => n.endsWith('.cjs') && n !== 'resolve.cjs');
  for (const name of files)
    await sb.writeFile(`/workspace/${name}`, readFileSync(join(gens, name)));
  console.log(`default limits, ${repeat} runs each`);
  for (const limit of limits) {
    for (const name of ['empty.cjs', ...files.sort()]) {
      const failed = [];
      for (let i = 0; i < repeat; i++) {
        const r = await sb.exec(name, {
          args: [`out.${name.slice(0, -4)}`],
          ...(limit === 0 ? {} : { memoryLimitMb: limit }),
        });
        if (r.exitCode !== 0 || r.stateRefused !== undefined || r.termination !== undefined)
          failed.push(r.stateRefused ?? r.termination ?? `exit ${r.exitCode}`);
      }
      console.log(
        `memoryLimitMb ${limit} ${name}: ${failed.length}/${repeat} failed ${failed.join(' ')}`,
      );
    }
  }
  await sb.destroy();
  process.exit(0);
}
const writes = [];
for (let i = 0; i < n; i++)
  writes.push(await time(() => sb.writeFile(`/workspace/w${i}.bin`, new Uint8Array(10 * 1024))));
row('host `writeFile` 10 KiB', spread(writes));
const reads = [];
for (let i = 0; i < n; i++) reads.push(await time(() => sb.list('/node_modules')));
row('host `list(/node_modules)`', spread(reads));

const execs = async (file, args, count, memoryLimitMb) => {
  const out = [];
  let last;
  for (let i = 0; i < count; i++)
    out.push(
      await time(async () => {
        last = await sb.exec(file, { args, memoryLimitMb });
      }),
    );
  return { ms: out, last };
};
const ok = (r) => r.exitCode === 0 && r.stateRefused === undefined && r.termination === undefined;
/** The smallest `memoryLimitMb` (4 MiB steps) the run passes with. */
const least = async (file, args) => {
  let lo = 4; // below validated min (8)
  let hi = 512; // passes
  while (hi - lo > 4) {
    const mid = lo + Math.round((hi - lo) / 8) * 4;
    const { last } = await execs(file, args, 1, mid);
    if (ok(last)) hi = mid;
    else lo = mid;
  }
  return hi;
};

await sb.writeFile('/workspace/empty.js', '');
await execs('empty.js', [], 1);
const empty = await execs('empty.js', [], n);
row('warm `exec` of an empty file', spread(empty.ms));
if (!noLeast) row('least `memoryLimitMb`, empty file', `${await least('empty.js', [])}`);
for (const name of readdirSync(gens)
  .filter((n) => n.endsWith('.cjs') && n !== 'resolve.cjs')
  .sort()) {
  const kind = name.slice(0, -4);
  await sb.writeFile(`/workspace/${name}`, readFileSync(join(gens, name)));
  await execs(name, [`out.${kind}`], 1);
  const r = await execs(name, [`out.${kind}`], n);
  if (!ok(r.last)) throw new Error(`${name}: ${JSON.stringify(r.last)}`);
  row(`warm \`exec\` of ${name}`, spread(r.ms));
  if (!noLeast) row(`least \`memoryLimitMb\`, ${name}`, `${await least(name, [`out.${kind}`])}`);
}
// Your process during one `exec` of pdf.cjs: its peak (heap + ArrayBuffers over the idle level)
// and the longest gap of a 1 ms timer (the event loop blocked by encoding / decoding the state).
gc();
const idleLevel = mem();
let peak = 0;
let stall = 0;
let last = performance.now();
const tick = setInterval(() => {
  const now = performance.now();
  stall = Math.max(stall, now - last);
  last = now;
  peak = Math.max(peak, mem() - idleLevel);
}, 1);
await sb.exec('pdf.cjs', { args: ['out.pdf'] });
clearInterval(tick);
row('your process during one `exec` (pdf): peak over idle', `${(peak / MiB).toFixed(0)} MiB`);
row('your event loop during one `exec` (pdf): longest stall', ms(stall));
await sb.destroy();
console.log(`\nnode ${process.version}, ${process.platform}/${process.arch}`);
console.log(`| | value |\n|---|---|\n${rows.map(([a, b]) => `| ${a} | ${b} |`).join('\n')}`);
process.exit(0);
