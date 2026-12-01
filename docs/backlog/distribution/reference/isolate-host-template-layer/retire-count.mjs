// Why workers end at 8 at once: `node retire-count.mjs <isolate-host package> <artifact> <rounds>`: 8 sandboxes
// run pdf.cjs at once, each round; counts the `retire` frames the workers sent (fd 3) and the workers the pool
// ended without one, and each retiring worker's RSS when its frame arrived.
import { ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [pkg, artifact, rounds] = process.argv.slice(2);
const RETIRE = 5;
const rss = (pid) => {
  try {
    return (
      Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0) / 1024
    );
  } catch {
    return 0;
  }
};
const retired = new Map();
let ended = 0;
let spawned = 0;
const spawn = ChildProcess.prototype.spawn;
ChildProcess.prototype.spawn = function (...args) {
  const r = spawn.apply(this, args);
  spawned++;
  let buf = Buffer.alloc(0);
  this.stdio[3]?.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 9 && buf.length >= 9 + buf.readUInt32BE(0)) {
      if (buf[4] === RETIRE && !retired.has(this.pid)) retired.set(this.pid, rss(this.pid));
      buf = buf.subarray(9 + buf.readUInt32BE(0));
    }
  });
  this.on('exit', () => {
    if (!retired.has(this.pid)) ended++;
  });
  return r;
};
const { createSandbox, poolReruns, registerTemplate } = await import(join(pkg, 'dist/index.js'));
const template = await registerTemplate(readFileSync(artifact));
const boxes = [];
for (let i = 0; i < 8; i++) {
  const sb = await createSandbox({ template });
  await sb.writeFile(
    '/workspace/pdf.cjs',
    readFileSync(join(pkg, 'tests/fixtures/template/pdf.cjs')),
  );
  boxes.push(sb);
}
const lat = [];
for (let i = 0; i < Number(rounds); i++) {
  await Promise.all(
    boxes.map(async (sb) => {
      const t = performance.now();
      const r = await sb.exec('pdf.cjs', { args: ['out'] });
      if (r.exitCode !== 0 || r.stateRefused || r.termination) throw new Error(JSON.stringify(r));
      lat.push(performance.now() - t);
    }),
  );
  await new Promise((r) => setTimeout(r, 300));
}
const own = [...retired.values()].map((x) => x - 84).sort((a, b) => a - b);
lat.sort((a, b) => a - b);
console.log(
  `${rounds} rounds of 8 pdf: spawned ${spawned}, retired by a frame ${retired.size}, ended without one ${ended}; own RSS at the retire frame ${own.map((x) => x.toFixed(0)).join(' ')} MiB; latency median ${lat[lat.length >> 1].toFixed(0)} ms; reruns ${poolReruns()}`,
);
process.exit(0);
