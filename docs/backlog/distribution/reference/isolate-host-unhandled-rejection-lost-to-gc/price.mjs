/**
 * What a build costs, for comparing two (the young generation's room, 2026-12-09). From the repository's root:
 *
 *   node docs/backlog/distribution/reference/isolate-host-unhandled-rejection-lost-to-gc/price.mjs <…/dist/index.js>
 *
 * Median ms of 40 empty `exec`s / `runCode`s; workers' RSS / peak RSS (MiB) when idle after them, after 4 and after 8 allocating
 * `runCode`s at once; ms of an allocating and of a keeping program; the floors (the least `memoryLimitMb` 12 runs in a row pass
 * with); the live heap (MiB, 1 MiB arrays kept) a limit of 32 / 64 / 128 / 256 admits before `memory`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const api = await import(pathToFileURL(resolve(process.argv[2])).href);
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const mine = (p) => {
  try {
    return (
      readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('child.js') &&
      readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' ')[1] === String(process.pid)
    );
  } catch {
    return false;
  }
};
const rss = () =>
  readdirSync('/proc')
    .filter((p) => /^\d+$/.test(p) && mine(p))
    .map((p) => {
      const s = readFileSync(`/proc/${p}/status`, 'utf8');
      return [/VmRSS:\s+(\d+)/, /VmHWM:\s+(\d+)/]
        .map((r) => Math.round(r.exec(s)[1] / 1024))
        .join('/');
    })
    .join(' ');
const out = {};
const sb = await api.createSandbox();
await sb.writeFile('a.js', 'console.log(1)');
for (let i = 0; i < 5; i++) await sb.exec('a.js');
let t = [];
for (let i = 0; i < 40; i++) {
  const s = performance.now();
  await sb.exec('a.js');
  t.push(performance.now() - s);
}
out.execMs = med(t).toFixed(1);
t = [];
for (let i = 0; i < 40; i++) {
  const s = performance.now();
  await api.runCode('console.log(1)');
  t.push(performance.now() - s);
}
out.runMs = med(t).toFixed(1);
out.rssEmpty = rss();
const A =
  'let s = 0; for (let i = 0; i < 3e6; i++) { s += [i, i + 1, { a: i }].length } console.log(s)';
const K =
  'const k = []; for (let i = 0; i < 4e5; i++) k.push({ a: i, b: [i] }); console.log(k.length)';
for (const [name, code] of [
  ['allocMs', A],
  ['keepMs', K],
]) {
  t = [];
  for (let i = 0; i < 5; i++) {
    const s = performance.now();
    await api.runCode(code, { timeoutMs: 60000 });
    t.push(performance.now() - s);
  }
  out[name] = med(t).toFixed(0);
}
await Promise.all(Array.from({ length: 4 }, () => api.runCode(A, { timeoutMs: 60000 })));
out.rssAfter4 = rss();
await Promise.all(Array.from({ length: 8 }, () => api.runCode(A, { timeoutMs: 60000 })));
out.rssAfter8 = rss();
const ok = async (f) => {
  for (let i = 0; i < 12; i++) if ((await f()).exitCode !== 0) return false;
  return true;
};
for (let m = 8; m <= 20; m++)
  if (await ok(() => api.runCode('console.log(1)', { memoryLimitMb: m }))) {
    out.floorRunCode = m;
    break;
  }
for (let m = 8; m <= 24; m++)
  if (await ok(() => sb.exec('a.js', { memoryLimitMb: m }))) {
    out.floorExec = m;
    break;
  }
for (const lim of [32, 64, 128, 256]) {
  let lo = 0;
  let hi = lim * 2;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const r = await api.runCode(
      `const k = []; for (let i = 0; i < ${mid}; i++) k.push(new Array(131072).fill(i)); console.log(k.length)`,
      { memoryLimitMb: lim, timeoutMs: 60000 },
    );
    if (r.exitCode === 0) lo = mid;
    else hi = mid;
  }
  out[`live${lim}`] = lo;
}
console.log(process.argv[2], JSON.stringify(out));
process.exit(0);
