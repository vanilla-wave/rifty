// What the worker's ceiling sees while a request arrives: max(rss − pendingBytes) − the same at idle.
// node arrive2.mjs <dist dir> <state|line> <out>      instrumented child.js in <dist dir>
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
const [dir, mode] = process.argv.slice(2);
const M = 1 << 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
for (const mib of [50, 150, 300, 600]) {
  const got = [];
  for (let k = 0; k < 3; k++) {
    const log = `${dir}/own.log`;
    rmSync(log, { force: true });
    const c = spawn(process.execPath, ['--no-node-snapshot', `${dir}/child.js`], {
      env: {},
      stdio: ['pipe', 'ignore', 'ignore', 'pipe'],
    });
    c.stdin.on('error', () => {});
    c.stdio[3].on('data', () => {});
    await sleep(1500);
    const p = Buffer.alloc(M, 0x78);
    if (mode === 'state')
      c.stdin.write(
        `${JSON.stringify({
          type: 'run',
          call: 1,
          code: '',
          memoryLimitMb: 4096,
          maxOutputBytes: M,
          bytes: mib * M + 1,
          sandbox: { path: '/workspace/a.js', args: [], maxFsBytes: mib * M * 2 },
        })}\n`,
      );
    else c.stdin.write('{"type":"run","call":1,"code":"1//');
    for (let i = 0; i < mib; i++)
      if (!c.stdin.write(p)) await new Promise((r) => c.stdin.once('drain', r));
    await sleep(700);
    c.kill('SIGKILL');
    await new Promise((r) => c.once('close', r));
    const L = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((l) => l.split(' ').map(Number));
    const idle = L.filter((x) => x[0] < 1200 && x[0] > 600).map((x) => x[1]);
    const base = Math.max(...idle);
    got.push(
      `${Math.round(Math.max(...L.map((x) => x[1])) - base)} (held ${Math.round(Math.max(...L.map((x) => x[2])))}; settled ${Math.round(L.at(-1)[1] - base)})`,
    );
  }
  rows.push(`${mib} MiB: ${got.join(' | ')}`);
}
console.log(
  `${process.argv[4]} — max own over idle, MiB (pending at max; 0.7 s after the last byte):\n  ${rows.join('\n  ')}`,
);
process.exit(0);
