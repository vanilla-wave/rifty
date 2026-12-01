// What parsing one request line costs the worker: peak RSS over what it held, divided by the line's bytes. A
// `cancel` line: parsed, then nothing runs. /proc every ms for 2.5 s. node line-cost.mjs <child.js> <kind> <MiB>...
// kinds: ascii | cjk (one character above U+00FF) | empties | one | two | twocjk (many small strings) | big.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [child, kind, ...sizes] = process.argv.slice(2);
const M = 1 << 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rss = (p) =>
  Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, 'utf8'))[1]) / 1024;
const items = {
  empties: () => '',
  one: () => 'a',
  two: (i) => (i % 1296).toString(36).padStart(2, '0'),
  twocjk: (i) =>
    String.fromCharCode(0x4e00 + (i % 5000)) +
    String.fromCharCode(0x4e00 + (Math.floor(i / 5000) % 5000)),
};
function line(n) {
  let pad;
  if (kind === 'ascii') pad = 'x'.repeat(n);
  else if (kind === 'cjk') pad = `${'x'.repeat(n)}中`;
  else if (kind === 'big') pad = Array.from({ length: Math.max(1, n / M) }, () => 'x'.repeat(M));
  else {
    const per = Buffer.byteLength(JSON.stringify(items[kind](0))) + 1;
    pad = Array.from({ length: Math.floor(n / per) }, (_, i) => items[kind](i));
  }
  return Buffer.from(`${JSON.stringify({ type: 'cancel', call: 99, pad })}\n`);
}
for (const mib of sizes.map(Number)) {
  const out = [];
  for (let k = 0; k < 3; k++) {
    const c = spawn(process.execPath, ['--no-node-snapshot', child], {
      env: {},
      stdio: ['pipe', 'ignore', 'ignore', 'pipe'],
    });
    c.stdin.on('error', () => {});
    c.stdio[3].on('data', () => {});
    await sleep(1200);
    const base = rss(c.pid);
    const bytes = line(mib * M);
    let peak = base;
    const timer = setInterval(() => {
      try {
        peak = Math.max(peak, rss(c.pid));
      } catch {}
    }, 1);
    c.stdin.write(bytes);
    await sleep(2500);
    clearInterval(timer);
    out.push(`${((peak - base) / (bytes.length / M)).toFixed(1)}×`);
    c.kill('SIGKILL');
    await new Promise((r) => c.once('close', r));
  }
  console.log(
    `${kind} ${mib} MiB line: ${out.join(' ')} (of ${(line(mib * M).length / M).toFixed(0)} MiB)`,
  );
}
process.exit(0);
