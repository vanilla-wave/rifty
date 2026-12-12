/**
 * The user rate: ordinary programs whose crash is an unhandled rejection, lost (exit 0, empty stderr; Node: 1 and its report).
 * From the repository's root, over a built `isolate-host` (`dist/index.js`, its `guest.js` beside it):
 *
 *   node docs/backlog/distribution/reference/isolate-host-unhandled-rejection-lost-to-gc/user.mjs <…/dist/index.js> <lane> <concurrency> <limit|default> [n=1]
 *
 * Lanes: `exec` (an empty sandbox), `template` (a sandbox over a small template), `runCode`. Each shape runs after N KB of
 * escaping garbage (the work a program did first), N = 0..2400 by 48, n runs a point. `ONLY=<shape,…>` narrows the shapes.
 * Prints `lost/runs` per shape, the N of each loss, and any other outcome (`ODD`).
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [dist, lane, concArg, limitArg, nArg] = process.argv.slice(2);
const { createSandbox, runCode } = await import(pathToFileURL(resolve(dist)).href);
const conc = Number(concArg);
const n = Number(nArg ?? 1);
const limits = limitArg === 'default' ? {} : { memoryLimitMb: Number(limitArg) };
const garbage = (kb) =>
  kb === 0
    ? ''
    : `for (let i = 0, x; i < ${kb * 8}; i++) { x = new Array(14).fill(i); globalThis.__x = x; } globalThis.__x = null;`;
const SHAPES = {
  asyncMain: (pre) => `async function main() { ${pre} throw new Error('crash'); } main();`,
  asyncMainNotLast: (pre) =>
    `async function main() { ${pre} throw new Error('crash'); } main(); console.log('started');`,
  awaitThrow: (pre) =>
    `async function main() { ${pre} await null; const cfg = JSON.parse('{"a":1}'); if (!cfg.b) throw new Error('missing b'); } main();`,
  thenThrow: (pre) =>
    `Promise.resolve().then(() => { ${pre} }).then(() => { throw new Error('crash'); });`,
  readMissing: (pre) =>
    `const fs = require('fs'); (async () => { ${pre} const t = await fs.promises.readFile('missing.json', 'utf8'); console.log(t); })();`,
  timerReject: (pre) => `setTimeout(() => { ${pre} Promise.reject(new Error('crash')); }, 1);`,
  // The program goes on allocating after its rejection, in the same turn: 512 KB.
  allocAfter: (pre) => `${pre} (async () => { throw new Error('crash'); })(); ${garbage(512)}`,
};
const only = process.env.ONLY?.split(',');
const jobs = [];
for (const [name, shape] of Object.entries(SHAPES))
  if (!only || only.includes(name))
    for (let kb = 0; kb <= 2400; kb += 48)
      for (let i = 0; i < n; i++) jobs.push([name, kb, shape(garbage(kb))]);
let template;
if (lane === 'template') {
  const { smallArtifact } = await import(
    pathToFileURL(resolve('packages/isolate-host/tests/small-template.ts')).href
  );
  template = smallArtifact({
    'lib/index.js': 'module.exports = 1;',
    'lib/package.json': '{"main":"index.js"}',
  });
}
const stat = {};
let next = 0;
const t0 = performance.now();
await Promise.all(
  Array.from({ length: conc }, async () => {
    for (let j = next++; j < jobs.length; j = next++) {
      const [name, kb, code] = jobs[j];
      let r;
      if (lane === 'runCode') r = await runCode(code, { timeoutMs: 30000, ...limits });
      else {
        const sb = await createSandbox(template ? { template } : {});
        try {
          await sb.writeFile('main.js', code);
          r = await sb.exec('main.js', { timeoutMs: 30000, ...limits });
        } finally {
          await sb.destroy();
        }
      }
      stat[name] ??= { runs: 0, lost: 0, at: [] };
      stat[name].runs++;
      if (r.exitCode === 0 && r.stderr === '') {
        stat[name].lost++;
        stat[name].at.push(kb);
      } else if (r.exitCode !== 1 || r.stderr === '')
        console.error('ODD', name, kb, r.exitCode, r.termination ?? '', r.stderr.slice(0, 80));
    }
  }),
);
let lost = 0;
for (const v of Object.values(stat)) lost += v.lost;
console.log(
  `${lane} c${conc} limit ${limitArg}: ${lost}/${jobs.length} in ${((performance.now() - t0) / 1000).toFixed(0)} s`,
  Object.entries(stat)
    .filter(([, v]) => v.lost)
    .map(([k, v]) => `${k} ${v.lost}/${v.runs} (KB ${[...new Set(v.at)].join(',')})`)
    .join('; '),
);
process.exit(0);
