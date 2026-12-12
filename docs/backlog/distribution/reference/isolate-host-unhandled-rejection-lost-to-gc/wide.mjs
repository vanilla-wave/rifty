/**
 * Past the young generation (the 2026-12-01 spike's probe): an async throw after N KB of escaping garbage, N = from..to by step, and the
 * same throw followed by 64 / 512 KB of it in the same turn; a sandbox's `exec`, 5 concurrent. From the repository's root:
 *
 *   node docs/backlog/distribution/reference/isolate-host-unhandled-rejection-lost-to-gc/wide.mjs <…/dist/index.js> <fromKB> <toKB> <stepKB> [n=1]
 *
 * `SHAPES=<shape,…>` narrows the shapes. Prints lost/runs per shape and the first places lost.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [dist, from, to, step, nn] = process.argv.slice(2);
const n = Number(nn ?? 1);
const { createSandbox } = await import(pathToFileURL(resolve(dist)).href);
const garbage = (kb) =>
  `for (let i = 0, x; i < ${kb * 8}; i++) { x = new Array(14).fill(i); globalThis.__x = x; }`;
const P = {
  asyncThrow: "(async () => { throw new Error('x') })();",
  afterAwait: "(async () => { await null; throw new Error('x') })();",
  in64: `(async () => { throw new Error('x') })(); ${garbage(64)}`,
  in512: `(async () => { throw new Error('x') })(); ${garbage(512)}`,
};
const jobs = [];
for (const name of (process.env.SHAPES ?? Object.keys(P).join(',')).split(','))
  for (let kb = Number(from); kb <= Number(to); kb += Number(step))
    for (let i = 0; i < n; i++) jobs.push([name, kb]);
const lost = {};
const runs = {};
let next = 0;
await Promise.all(
  Array.from({ length: 5 }, async () => {
    while (next < jobs.length) {
      const [name, kb] = jobs[next++];
      const sb = await createSandbox();
      await sb.writeFile('main.js', garbage(kb) + P[name]);
      const r = await sb.exec('main.js', { timeoutMs: 60000 });
      await sb.destroy();
      runs[name] = (runs[name] ?? 0) + 1;
      if (r.exitCode === 0 && r.stderr === '') {
        lost[name] ??= [];
        lost[name].push(kb);
      }
    }
  }),
);
console.log(
  dist,
  `${from}-${to}/${step}`,
  Object.entries(runs)
    .map(([k, v]) => `${k} ${lost[k]?.length ?? 0}/${v}`)
    .join(', '),
  JSON.stringify(
    Object.fromEntries(
      Object.entries(lost).map(([k, v]) => [k, v.sort((a, b) => a - b).slice(0, 8)]),
    ),
  ),
);
process.exit(0);
