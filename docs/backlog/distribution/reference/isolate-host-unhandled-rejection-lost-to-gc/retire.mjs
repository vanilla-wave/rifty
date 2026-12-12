/**
 * How often workers retire (a new worker process each time): rounds of 4 and of 8 allocating `runCode`s at once, then 40 empty
 * `exec`s; counts the worker processes this process spawned (linux, /proc). From the repository's root:
 *
 *   node docs/backlog/distribution/reference/isolate-host-unhandled-rejection-lost-to-gc/retire.mjs <…/dist/index.js> [rounds=20]
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const api = await import(pathToFileURL(resolve(process.argv[2])).href);
const rounds = Number(process.argv[3] ?? 20);
const seen = new Set();
const sample = () => {
  for (const p of readdirSync('/proc'))
    if (/^\d+$/.test(p))
      try {
        if (
          readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('child.js') &&
          readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' ')[1] ===
            String(process.pid)
        )
          seen.add(p);
      } catch {}
};
const tick = setInterval(sample, 5);
const A =
  'let s = 0; for (let i = 0; i < 3e6; i++) { s += [i, i + 1, { a: i }].length } console.log(s)';
const out = {};
for (const width of [4, 8]) {
  const before = seen.size;
  for (let i = 0; i < rounds; i++)
    await Promise.all(Array.from({ length: width }, () => api.runCode(A, { timeoutMs: 60000 })));
  sample();
  out[`workers${width}`] = seen.size - before;
}
const sb = await api.createSandbox();
await sb.writeFile('a.js', 'console.log(1)');
const before = seen.size;
for (let i = 0; i < 40; i++) await sb.exec('a.js');
sample();
out.workersExec = seen.size - before;
clearInterval(tick);
console.log(process.argv[2], JSON.stringify(out));
process.exit(0);
