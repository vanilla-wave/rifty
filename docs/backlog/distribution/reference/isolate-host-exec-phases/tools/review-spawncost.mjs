// spawncost.mjs: the consumer-thread cost of one child_process spawn at a given RSS (touched Buffers).
import { spawn } from 'node:child_process';
const hold = [];
const med = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
for (const gb of [0, 1, 2.5]) {
  while (hold.reduce((s, b) => s + b.length, 0) < gb * 2 ** 30)
    hold.push(Buffer.alloc(256 * 2 ** 20, 1));
  const walls = [];
  const cpus = [];
  const lives = [];
  for (let i = 0; i < 20; i++) {
    const c0 = process.threadCpuUsage();
    const t = performance.now();
    const ch = spawn('/bin/true', [], { stdio: 'ignore' });
    walls.push(performance.now() - t);
    const c = process.threadCpuUsage(c0);
    cpus.push((c.user + c.system) / 1000);
    await new Promise((r) => ch.on('exit', r));
    lives.push(performance.now() - t);
  }
  console.log(
    `rss ${(process.memoryUsage.rss() / 2 ** 30).toFixed(2)} GiB: spawn() returns in ${med(walls).toFixed(2)} ms (thread CPU ${med(cpus).toFixed(2)}), /bin/true exit after ${med(lives).toFixed(1)} ms`,
  );
}
// ps -A as measure-template runs it
const pw = [];
for (let i = 0; i < 10; i++) {
  const t = performance.now();
  await new Promise((r) =>
    spawn('ps', ['-A', '-o', 'ppid=,rss=,args='], { stdio: 'ignore' }).on('exit', r),
  );
  pw.push(performance.now() - t);
}
console.log(`ps -A: ${med(pw).toFixed(0)} ms each`);
