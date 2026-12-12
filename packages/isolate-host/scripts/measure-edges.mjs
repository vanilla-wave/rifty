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
 *   and for one with a character above U+00FF (README §API, Q);
 * - S: how far a guest allocating as fast as it can gets past its worker's RSS ceiling before the
 *   watchdog's sample stops it (README §API, S): the most over 10 runs.
 * - zlib: seconds a sandbox `exec` takes for 500 concurrent `gzip` one-shots (README §Cost; no thread
 *   pool, every state alive at once: backlog runtime-js/isolate-guest-no-thread-pool), median of 3.
 * - register: the longest event-loop gap while `registerTemplate` decodes a template of 12 000 levels
 *   (README §Sandbox template, Intake; one synchronous decode), the most of 3 processes.
 * - room / lost: an unhandled rejection's report a young GC takes (compat «Unhandled rejection whose
 *   promise the GC collects»): the most a program allocates after its rejection, in its turn, and keeps
 *   it (MiB, 256 KiB steps, sandbox `exec`, default limit); the reports lost by seven ordinary crash
 *   shapes after 0–2.4 MB of prior work, 4 concurrent `exec`s
 *   (`docs/backlog/distribution/reference/isolate-host-unhandled-rejection-lost-to-gc/user.mjs`, n 1).
 * - over / under: what `memoryLimitMb` 128 admits (README §API): of 40 `runCode`s, 4 at once, keeping 200 MiB
 *   in 64 KiB arrays, how many complete; keeping 88 MiB, how many end `memory`.
 * - deep equality: ms one `util.isDeepStrictEqual` of two equal `Buffer`s of 1 MiB and of 16 MiB
 *   takes in a `runCode` guest (README §Cost; ADR-0593), median of 20 in one run, warm.
 *
 * Prints a markdown table (the `nightly` workflow puts it in its run summary) and exits 1 when a value
 * is further than its tolerance from what the README states: then the README changes, with this
 * run's numbers. Linux only (/proc).
 */
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** What README §API (zlib: §Cost) states; change both together. */
const STATED = {
  runCode: 10,
  exec: 13,
  qAscii: 4.0,
  qWide: 6.0,
  s: 500,
  zlib500: 0.5,
  register: 3,
  room: 8,
  lost: 0,
  over: 15,
  under: 0,
  deepEqual1MiB: 3,
  deepEqual16MiB: 40,
};
/**
 * How far a measurement may sit from it before it is drift (Q: half a copy of the line; S: 100 MiB;
 * zlib: a fivefold worsening; register: twofold).
 */
const TOLERANCE = {
  floor: 1,
  q: 0.5,
  s: 100,
  zlib: 2,
  register: 3,
  room: 1,
  lost: 3,
  over: 12,
  under: 2,
  deepEqual1MiB: 12,
  deepEqual16MiB: 160,
};
const RUNS = 20;
const MiB = 2 ** 20;

const { runCode, createSandbox, registerTemplate } = await import('../dist/index.js');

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

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
// The tests' preloads: the watchdog samples on SIGUSR2 only; each RSS read goes out on fd 4.
const PRELOADS = [
  '../tests/fixtures/watchdog-clock/manual.mjs',
  '../tests/fixtures/os-rss/os-rss.mjs',
];
/** A `/proc/<pid>/<file>` field's first word. */
const field = (pid, file, name) =>
  new RegExp(`^${name}:\\s+(\\w+)`, 'm').exec(readFileSync(`/proc/${pid}/${file}`, 'utf8'))?.[1] ??
  '';
const pause = () => new Promise((r) => setTimeout(r, 1));
/**
 * One `cancel` line padded with `pad`, on a fresh worker: its peak RSS (VmHWM, reset once the worker
 * is idle) over what it held then, per line byte. Each step waits for an event, none for a time: the
 * worker armed its watchdog (SIGUSR2 caught), its own read, the line read (rchar), a sample after the
 * turn that parsed it. The job's timeout bounds the waits.
 */
async function cost(pad) {
  const worker = spawn(
    process.execPath,
    ['--no-node-snapshot', ...PRELOADS.flatMap((p) => ['--import', at(p)]), at('../dist/child.js')],
    { env: {}, stdio: ['pipe', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );
  worker.stdin.on('error', () => {}); // killed with input unread
  let ended = false;
  const reads = [];
  let wake = () => {};
  let text = '';
  worker.stdio[4].setEncoding('utf8').on('data', (chunk) => {
    text += chunk;
    const lines = text.split('\n');
    text = lines.pop() ?? '';
    for (const l of lines) if (l.startsWith('rss ')) reads.push(Number(l.slice(4)));
    wake();
  });
  worker.on('close', () => {
    ended = true;
    wake();
  });
  /** One watchdog sample: the worker's own RSS read, in a turn after the one running now. */
  const sample = async () => {
    const n = reads.length;
    process.kill(worker.pid, 'SIGUSR2');
    while (reads.length === n) {
      if (ended) throw new Error('measure-edges: the worker ended');
      await new Promise((r) => {
        wake = r;
      });
    }
    return reads[n];
  };
  const rchar = () => Number(field(worker.pid, 'io', 'rchar'));
  try {
    // SIGUSR2 caught: the watchdog is armed, so its module ran to the end (stdin read from there on).
    while (!(BigInt(`0x${field(worker.pid, 'status', 'SigCgt') || 0}`) & (1n << 11n))) {
      if (ended) throw new Error('measure-edges: the worker ended');
      await pause();
    }
    const base = await sample();
    const from = rchar();
    writeFileSync(`/proc/${worker.pid}/clear_refs`, '5'); // VmHWM := VmRSS
    const line = `${JSON.stringify({ type: 'cancel', call: 99, pad })}\n`;
    worker.stdin.write(line);
    while (rchar() < from + Buffer.byteLength(line)) {
      if (ended) throw new Error('measure-edges: the worker ended');
      await pause();
    }
    await sample();
    const peak = Number(field(worker.pid, 'status', 'VmHWM')) * 1024;
    return (peak - base) / Buffer.byteLength(line);
  } finally {
    worker.kill('SIGKILL');
  }
}
/**
 * S: `new Array(2 ** 28).fill(0)` at memoryLimitMb 64 (worker ceiling 448 MiB): the peak RSS (VmHWM)
 * any worker of this process reached during the call, over that ceiling, MiB. Each child's VmHWM is
 * reset when first seen and read every turn until the call settles (a dying worker's last turn of
 * growth may be missed: it reads low, never high).
 */
async function overshoot() {
  await runCode('1');
  const peaks = new Map();
  let settled = false;
  const call = runCode('new Array(2 ** 28).fill(0)', { memoryLimitMb: 64, timeoutMs: 60_000 });
  call.finally(() => {
    settled = true;
  });
  while (!settled) {
    const kids = readFileSync(`/proc/self/task/${process.pid}/children`, 'utf8').split(' ');
    for (const pid of kids.filter(Boolean)) {
      try {
        if (!peaks.has(pid)) writeFileSync(`/proc/${pid}/clear_refs`, '5');
        peaks.set(pid, Math.max(peaks.get(pid) ?? 0, Number(field(pid, 'status', 'VmHWM')) / 1024));
      } catch {} // gone between the list and the read
    }
    await new Promise((r) => setImmediate(r));
  }
  const r = await call;
  if (r.termination !== 'memory')
    throw new Error(`measure-edges: S run ended ${JSON.stringify(r)}`);
  return Math.max(...peaks.values()) - (256 + 3 * 64);
}
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

// S in a process of its own: S is read against 448 MiB, and a worker the other edges' calls left
// above 256 MiB starts the next call's ceiling there (its base: src/child/main.ts) — read high.
if (process.argv[2] === 's') {
  const over = [];
  for (let i = 0; i < 10; i++) over.push(await overshoot());
  console.log(JSON.stringify(over));
  process.exit(0);
}

// A process of its own: a registered template is kept for the process's life (this one: 276 MiB).
if (process.argv[2] === 'register') {
  const { smallArtifact } = await import('../tests/small-template.ts');
  const artifact = smallArtifact({ [`${'d/'.repeat(12_000)}f`]: 'x' });
  let last = performance.now();
  let gap = 0;
  const tick = setInterval(() => {
    const now = performance.now();
    gap = Math.max(gap, now - last);
    last = now;
  }, 5);
  last = performance.now();
  await registerTemplate(artifact);
  await new Promise((r) => setTimeout(r, 10));
  clearInterval(tick);
  console.log(JSON.stringify(gap / 1000));
  process.exit(0);
}

const runCodeFloor = await floor(async (mb) =>
  ok(await runCode('console.log(1)', { memoryLimitMb: mb })),
);
const sb = await createSandbox();
await sb.writeFile('a.js', 'console.log(1)');
const execFloor = await floor(async (mb) => ok(await sb.exec('a.js', { memoryLimitMb: mb })));
await sb.destroy();
const garbage = (kb) =>
  `for (let i = 0, x; i < ${kb * 8}; i++) { x = new Array(14).fill(i); globalThis.__x = x; }`;
const isLost = (r) => r.exitCode === 0 && r.stderr === '';
let roomMb = 0;
const roomBox = await createSandbox();
for (let kb = 4096; kb <= 16384; kb += 256) {
  await roomBox.writeFile('r.js', `(async () => { throw new Error('crash'); })(); ${garbage(kb)}`);
  if (isLost(await roomBox.exec('r.js'))) break;
  roomMb = kb / 1024;
}
await roomBox.destroy();
const SHAPES = [
  (pre) => `async function main() { ${pre} throw new Error('crash'); } main();`,
  (pre) =>
    `async function main() { ${pre} throw new Error('crash'); } main(); console.log('started');`,
  (pre) =>
    `async function main() { ${pre} await null; const c = JSON.parse('{"a":1}'); if (!c.b) throw new Error('missing b'); } main();`,
  (pre) => `Promise.resolve().then(() => { ${pre} }).then(() => { throw new Error('crash'); });`,
  (pre) =>
    `const fs = require('fs'); (async () => { ${pre} console.log(await fs.promises.readFile('missing.json', 'utf8')); })();`,
  (pre) => `setTimeout(() => { ${pre} Promise.reject(new Error('crash')); }, 1);`,
  (pre) => `${pre} (async () => { throw new Error('crash'); })(); ${garbage(512)}`,
];
const programs = SHAPES.flatMap((shape) =>
  Array.from({ length: 51 }, (_, i) =>
    shape(i === 0 ? '' : `${garbage(i * 48)} globalThis.__x = null;`),
  ),
);
let lostCount = 0;
let nextProgram = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let j = nextProgram++; j < programs.length; j = nextProgram++) {
      const box = await createSandbox();
      await box.writeFile('main.js', programs[j]);
      if (isLost(await box.exec('main.js', { timeoutMs: 30_000 }))) lostCount++;
      await box.destroy();
    }
  }),
);
const keeping = async (mib) => {
  const code = `const k = []; for (let i = 0; i < ${mib * 16}; i++) k.push(new Array(8192).fill(i)); console.log(k.length)`;
  const out = { ok: 0, memory: 0 };
  for (let round = 0; round < 10; round++)
    for (const r of await Promise.all(
      Array.from({ length: 4 }, () => runCode(code, { memoryLimitMb: 128, timeoutMs: 60_000 })),
    ))
      if (r.exitCode === 0) out.ok++;
      else if (r.termination === 'memory') out.memory++;
  return out;
};
const admitOver = await keeping(200);
const admitUnder = await keeping(88);
const zlib = await createSandbox();
await zlib.writeFile(
  'z.js',
  "const g = require('util').promisify(require('zlib').gzip);\n" +
    "Promise.all(Array.from({ length: 500 }, (_, i) => g('hello ' + i))).then((a) => console.log(a.length));\n",
);
const zlibSeconds = [];
for (let i = 0; i < 3; i++) {
  const t = performance.now();
  const r = await zlib.exec('z.js', { memoryLimitMb: 512, timeoutMs: 120_000 });
  if (r.stdout !== '500\n' || r.exitCode !== 0)
    throw new Error(`measure-edges: zlib run ${JSON.stringify(r)}`);
  zlibSeconds.push((performance.now() - t) / 1000);
}
await zlib.destroy();
const ascii = [];
const wide = [];
for (let i = 0; i < 3; i++) {
  ascii.push(await cost('x'.repeat(48 * MiB)));
  wide.push(await cost(`${'x'.repeat(48 * MiB)}中`));
}
const over = JSON.parse(
  execFileSync(process.execPath, [fileURLToPath(import.meta.url), 's'], { encoding: 'utf8' }),
);

const register = Array.from({ length: 3 }, () =>
  JSON.parse(
    execFileSync(process.execPath, [fileURLToPath(import.meta.url), 'register'], {
      encoding: 'utf8',
    }),
  ),
);

/** Median ms of 20 warm comparisons of two equal `Buffer`s of `bytes` in one `runCode` guest. */
async function deepEqualMs(bytes) {
  const r = await runCode(
    `const util = require('util');
const a = Buffer.alloc(${bytes}, 7);
const b = Buffer.alloc(${bytes}, 7);
util.isDeepStrictEqual(a, b);
const ms = [];
for (let i = 0; i < 20; i++) {
  const t = performance.now();
  if (!util.isDeepStrictEqual(a, b)) throw new Error('not equal');
  ms.push(performance.now() - t);
}
console.log(ms.sort((x, y) => x - y)[10]);
`,
  );
  if (r.exitCode !== 0) throw new Error(`measure-edges: deep equality ${JSON.stringify(r)}`);
  return Number(r.stdout);
}
const deepEqual1MiB = await deepEqualMs(MiB);
const deepEqual16MiB = await deepEqualMs(16 * MiB);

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
  [
    'S, past a 448 MiB ceiling, MiB (most of 10)',
    STATED.s,
    Math.max(...over),
    TOLERANCE.s,
    over.map((x) => x.toFixed(0)).join(', '),
  ],
  [
    'zlib: 500 concurrent `gzip` one-shots in `exec`, s',
    STATED.zlib500,
    median(zlibSeconds),
    TOLERANCE.zlib,
    zlibSeconds.map((x) => x.toFixed(2)).join(', '),
  ],
  [
    '`registerTemplate`, 12 000 levels: longest event-loop gap, s (most of 3)',
    STATED.register,
    Math.max(...register),
    TOLERANCE.register,
    register.map((x) => x.toFixed(2)).join(', '),
  ],
  [
    'room: MiB a program allocates after its unhandled rejection and keeps the report',
    STATED.room,
    roomMb,
    TOLERANCE.room,
    '',
  ],
  [
    `lost: reports of ${programs.length} ordinary crashing programs lost (exit 0, empty stderr)`,
    STATED.lost,
    lostCount,
    TOLERANCE.lost,
    '',
  ],
  [
    'over: of 40 `runCode`s keeping 200 MiB at limit 128, completed',
    STATED.over,
    admitOver.ok,
    TOLERANCE.over,
    `memory ${admitOver.memory}`,
  ],
  [
    'under: of 40 `runCode`s keeping 88 MiB at limit 128, ended `memory`',
    STATED.under,
    admitUnder.memory,
    TOLERANCE.under,
    `completed ${admitUnder.ok}`,
  ],
  [
    '`util.isDeepStrictEqual` of two equal 1 MiB `Buffer`s in `runCode`, ms (median of 20)',
    STATED.deepEqual1MiB,
    deepEqual1MiB,
    TOLERANCE.deepEqual1MiB,
    '',
  ],
  ['the same, 16 MiB, ms', STATED.deepEqual16MiB, deepEqual16MiB, TOLERANCE.deepEqual16MiB, ''],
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
