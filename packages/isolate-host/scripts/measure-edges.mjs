#!/usr/bin/env node
/**
 * Measured edges README §API states as approximate: watched, not pinned in a blocking test (the user,
 * 2026-12-06: «примерно X… следить, но можно не пинить»). Usage, from the package directory after
 * `pnpm run build`:
 *
 *   node scripts/measure-edges.mjs
 *
 * - floor: the least `memoryLimitMb` at which every one of RUNS runs of `runCode('console.log(1)')`,
 *   and of a sandbox `exec` of that file, ends `1\n` exit 0 (it moves with `guest.js`'s size);
 * - Q: a request line's peak cost to its worker while it is parsed, × its bytes, for an ASCII line
 *   and for one with a character above U+00FF (README §API, Q).
 *
 * Prints a markdown table (the `isolate-host edges` workflow puts it in its run summary) and exits 1
 * when a value is further than its tolerance from what the README states: then the README changes,
 * with this run's numbers.
 */
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** What README §API states; change both together. */
const STATED = { runCode: 10, exec: 12, qAscii: 4.0, qWide: 6.0 };
/** How far a measurement may sit from it before it is drift. */
const TOLERANCE = { floor: 1, q: 1.0 };
const RUNS = 20;
const MiB = 2 ** 20;

const { runCode, createSandbox } = await import('../dist/index.js');

/** The least limit from 8 up (to 32) at which `run(limit)` succeeds RUNS times; the misses below it. */
async function floor(run) {
  const misses = [];
  for (let mb = 8; mb <= 32; mb++) {
    let ran = 0;
    for (let i = 0; i < RUNS; i++) if (await run(mb)) ran++;
    if (ran === RUNS) return { mb, misses };
    misses.push(`${mb}: ${ran}/${RUNS}`);
  }
  return { mb: Number.NaN, misses };
}
const ok = (r) => r.stdout === '1\n' && r.exitCode === 0;

const rss = (pid) => {
  const out = execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim();
  return out === '' ? 0 : Number(out) * 1024;
};
/** One `cancel` line padded with `pad`, on a fresh worker: its peak RSS over what it held before, per line byte. */
async function cost(pad) {
  const worker = spawn(
    process.execPath,
    ['--no-node-snapshot', fileURLToPath(new URL('../dist/child.js', import.meta.url))],
    { env: {}, stdio: ['pipe', 'ignore', 'ignore', 'pipe'] },
  );
  try {
    await new Promise((r) => setTimeout(r, 1200));
    const base = rss(worker.pid);
    const line = `${JSON.stringify({ type: 'cancel', call: 99, pad })}\n`;
    worker.stdin.write(line);
    let peak = base;
    for (const end = Date.now() + 6000; Date.now() < end; ) {
      peak = Math.max(peak, rss(worker.pid));
      await new Promise((r) => setTimeout(r, 1));
    }
    return (peak - base) / Buffer.byteLength(line);
  } finally {
    worker.kill('SIGKILL');
  }
}
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const runCodeFloor = await floor(async (mb) =>
  ok(await runCode('console.log(1)', { memoryLimitMb: mb })),
);
const sb = await createSandbox();
await sb.writeFile('a.js', 'console.log(1)');
const execFloor = await floor(async (mb) => ok(await sb.exec('a.js', { memoryLimitMb: mb })));
await sb.destroy();
const ascii = [];
const wide = [];
for (let i = 0; i < 3; i++) {
  ascii.push(await cost('x'.repeat(48 * MiB)));
  wide.push(await cost(`${'x'.repeat(48 * MiB)}中`));
}

const rows = [
  [
    '`runCode` floor, MiB',
    STATED.runCode,
    runCodeFloor.mb,
    TOLERANCE.floor,
    runCodeFloor.misses.join(', '),
  ],
  [
    'sandbox `exec` floor, MiB',
    STATED.exec,
    execFloor.mb,
    TOLERANCE.floor,
    execFloor.misses.join(', '),
  ],
  [
    'Q, ASCII line, × its bytes',
    STATED.qAscii,
    median(ascii),
    TOLERANCE.q,
    ascii.map((x) => x.toFixed(1)).join(', '),
  ],
  [
    'Q, a character above U+00FF, ×',
    STATED.qWide,
    median(wide),
    TOLERANCE.q,
    wide.map((x) => x.toFixed(1)).join(', '),
  ],
];
let drift = false;
console.log(
  `isolate-host edges — ${new Date().toISOString().slice(0, 10)}, node ${process.version}, ${process.platform}/${process.arch}\n`,
);
console.log('| edge | README | measured | drift | detail |\n|---|---|---|---|---|');
for (const [name, stated, measured, tolerance, detail] of rows) {
  const moved = !(Math.abs(measured - stated) <= tolerance);
  drift ||= moved;
  const shown = Number.isInteger(measured) ? measured : measured.toFixed(1);
  console.log(`| ${name} | about ${stated} | ${shown} | ${moved ? '**yes**' : 'no'} | ${detail} |`);
}
process.exit(drift ? 1 : 0);
