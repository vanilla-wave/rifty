// Peak RSS of a worker from before a sandbox request arrives until 50 ms after its line left the consumer's stdin
// (the call enters at its line's end; its restore starts after the bundle compiles). /proc every ms. node peak2.mjs <child.js> <N,L>...
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
const [child, ...pairs] = process.argv.slice(2);
const M = 1 << 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rss = (p) =>
  Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, 'utf8'))[1]) / 1024;
for (const pr of pairs) {
  const [N, L] = pr.split(',').map(Number);
  const res = [];
  for (let k = 0; k < 3; k++) {
    const c = spawn(process.execPath, ['--no-node-snapshot', child], {
      env: {},
      stdio: ['pipe', 'ignore', 'ignore', 'pipe'],
    });
    c.stdin.on('error', () => {});
    c.stdio[3].on('data', () => {});
    await sleep(600);
    c.stdin.write(
      `${JSON.stringify({ type: 'run', call: 1, code: 'setTimeout(() => {}, 60000)', memoryLimitMb: 16, maxOutputBytes: M })}\n`,
    );
    await sleep(700);
    let peak = 0;
    const iv = setInterval(() => {
      try {
        peak = Math.max(peak, rss(c.pid));
      } catch {}
    }, 1);
    c.stdin.write(`${JSON.stringify({ type: 'bytes', bytes: N * M })}\n`);
    const p = Buffer.alloc(M, 7);
    for (let i = 0; i < N; i++)
      if (!c.stdin.write(p)) await new Promise((r) => c.stdin.once('drain', r));
    const line = `${JSON.stringify({ type: 'run', call: 2, code: '', memoryLimitMb: 3000, maxOutputBytes: M, sandbox: { path: '/workspace/a.js', args: ['x'.repeat(L * M)], maxFsBytes: 4e9 } })}\n`;
    await new Promise((r) => c.stdin.write(line, r));
    await sleep(50);
    clearInterval(iv);
    res.push(Math.round(peak));
    c.kill('SIGKILL');
    await new Promise((r) => c.once('close', r));
  }
  console.log(
    `state ${N} MiB, args ${L} MiB: peak RSS MiB ${res.join(' ')}; bound 304 + N + 5 L = ${304 + N + 5 * L}`,
  );
}
process.exit(0);
