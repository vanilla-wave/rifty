#!/usr/bin/env node
/**
 * Acceptance probe for `static-slot.mjs` (not a gate; run once, when the machine is quiet):
 * `node tools/checks/static-slot-load.mjs <worktree>...` starts one static stage
 * (`pr-check.mjs`) in each worktree at once, samples the machine every 500 ms and prints peak
 * gate RSS, MemAvailable minimum, swap growth and per-run wall + slot wait. Aborts every run
 * when MemAvailable falls under ABORT_GIB. Linux (/proc).
 */
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ABORT_GIB = 3;
const GIB_KB = 2 ** 20;
const dirs = process.argv.slice(2).map((d) => resolve(d));
if (dirs.length === 0) {
  console.error('usage: static-slot-load.mjs <worktree>...');
  process.exit(2);
}

function meminfo() {
  const m = readFileSync('/proc/meminfo', 'utf8');
  const kb = (/** @type {string} */ k) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(m)?.[1]);
  return { avail: kb('MemAvailable'), swap: kb('SwapTotal') - kb('SwapFree') };
}

/** RSS (kB) of every process whose process group is one of `pgids`. */
function groupRss(/** @type {Set<number>} */ pgids) {
  let sum = 0;
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = readFileSync(`/proc/${d}/stat`, 'utf8');
      const pgid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[2]);
      if (!pgids.has(pgid)) continue;
      sum += Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${d}/status`, 'utf8'))?.[1] ?? 0);
    } catch {}
  }
  return sum;
}

const start = meminfo();
const t0 = Date.now();
let peakRss = 0;
let minAvail = start.avail;
let peakSwap = start.swap;
let aborted = false;
const runs = dirs.map((cwd) => {
  const child = spawn(process.execPath, [join(cwd, 'tools/checks/pr-check.mjs')], {
    cwd,
    detached: true, // own process group: sampled and aborted as one
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const run = { cwd, child, out: '', code: /** @type {number | null} */ (null), wallMs: 0 };
  child.stdout.on('data', (d) => {
    run.out += d;
  });
  child.stderr.on('data', (d) => {
    run.out += d;
  });
  return run;
});
const pgids = new Set(runs.map((r) => /** @type {number} */ (r.child.pid)));
const timer = setInterval(() => {
  const m = meminfo();
  peakRss = Math.max(peakRss, groupRss(pgids));
  minAvail = Math.min(minAvail, m.avail);
  peakSwap = Math.max(peakSwap, m.swap);
  if (m.avail < ABORT_GIB * GIB_KB && !aborted) {
    aborted = true;
    console.log(`ABORT: MemAvailable ${(m.avail / GIB_KB).toFixed(2)} GiB < ${ABORT_GIB} GiB`);
    for (const p of pgids) {
      try {
        process.kill(-p, 'SIGKILL');
      } catch {}
    }
  }
}, 500);
await Promise.all(
  runs.map(
    (r) =>
      new Promise((done) =>
        r.child.on('close', (code) => {
          r.code = code;
          r.wallMs = Date.now() - t0;
          done(null);
        }),
      ),
  ),
);
clearInterval(timer);
const gib = (/** @type {number} */ kb) => (kb / GIB_KB).toFixed(2);
console.log(
  `K=${runs.length}${aborted ? ' ABORTED' : ''}: gate RSS peak ${gib(peakRss)} GiB; MemAvailable ${gib(start.avail)} → min ${gib(minAvail)} GiB; swap ${gib(start.swap)} → peak ${gib(peakSwap)} GiB (growth ${gib(peakSwap - start.swap)})`,
);
console.log(
  `total wall ${(Math.max(...runs.map((r) => r.wallMs)) / 1000).toFixed(1)}s, mean latency ${(runs.reduce((s, r) => s + r.wallMs, 0) / runs.length / 1000).toFixed(1)}s`,
);
for (const r of runs) {
  const waited = /took stage slot \d+\/\d+ after (\d+)s/.exec(r.out)?.[1] ?? '0';
  const verdict =
    /✓ pr:check passed \(\d+\)|✗ pr:check failed[^\n]*/.exec(r.out)?.[0] ?? 'no verdict';
  console.log(
    `  ${(r.wallMs / 1000).toFixed(1)}s wall, waited ${waited}s, exit ${r.code}: ${verdict} — ${r.cwd}`,
  );
}
for (const r of runs.filter((x) => x.code !== 0))
  console.log(`\n--- ${r.cwd}\n${r.out.slice(-3000)}`);
process.exit(aborted || runs.some((r) => r.code !== 0) ? 1 : 0);
