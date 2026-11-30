// calib.mjs <compute|copy> <K>: K processes at once; each prints wall and its CPU (ms) for a fixed work.
import { fork } from 'node:child_process';
const [kind, k] = process.argv.slice(2);
if (process.send === undefined && k !== undefined) {
  const outs = await Promise.all(
    Array.from(
      { length: Number(k) },
      () =>
        new Promise((res) => {
          const c = fork(new URL(import.meta.url).pathname, [kind]);
          c.on('message', res);
        }),
    ),
  );
  const med = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
  console.log(
    `${kind} K=${k}: wall median ${med(outs.map((o) => o.wall)).toFixed(0)} ms (max ${Math.max(...outs.map((o) => o.wall)).toFixed(0)}), cpu median ${med(outs.map((o) => o.cpu)).toFixed(0)} ms`,
  );
  process.exit(0);
}
const cpu = () => {
  const u = process.threadCpuUsage();
  return (u.user + u.system) / 1000;
};
const src = Buffer.alloc(88 << 20, 7);
const dst = Buffer.alloc(88 << 20);
// start together-ish: busy-wait to the next 200 ms boundary
const go = Math.ceil(Date.now() / 200) * 200 + 200;
while (Date.now() < go);
const t0 = performance.now();
const c0 = cpu();
if (kind === 'compute') {
  let x = 0;
  for (let i = 0; i < 4e8; i++) x = (x * 31 + i) | 0;
  globalThis.x = x;
} else for (let i = 0; i < 20; i++) src.copy(dst);
process.send({ wall: performance.now() - t0, cpu: cpu() - c0 });
process.exit(0);
