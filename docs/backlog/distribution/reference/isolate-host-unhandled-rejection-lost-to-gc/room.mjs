/**
 * The room: how much a program may allocate after its rejection, in its turn, before the report is lost. From the repository's root:
 *
 *   node docs/backlog/distribution/reference/isolate-host-unhandled-rejection-lost-to-gc/room.mjs <…/dist/index.js> <exec|template|runCode> <limit|default> [n=3] [toKB=20480] [stepKB=256]
 *
 * `(async () => { throw … })();` then X KB of escaping garbage, X = 0..toKB, n runs each, 4 concurrent; prints the lost count per X that lost.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [dist, lane, limitArg, nArg, toArg, stepArg] = process.argv.slice(2);
const { createSandbox, runCode } = await import(pathToFileURL(resolve(dist)).href);
const n = Number(nArg ?? 3);
const limits = limitArg === 'default' ? {} : { memoryLimitMb: Number(limitArg) };
const garbage = (kb) =>
  `for (let i = 0, x; i < ${kb * 8}; i++) { x = new Array(14).fill(i); globalThis.__x = x; }`;
let template;
if (lane === 'template') {
  const { smallArtifact } = await import(
    pathToFileURL(resolve('packages/isolate-host/tests/small-template.ts')).href
  );
  template = smallArtifact({ 'lib/index.js': 'module.exports = 1;' });
}
const jobs = [];
for (let kb = 0; kb <= Number(toArg ?? 20480); kb += Number(stepArg ?? 256))
  for (let i = 0; i < n; i++) jobs.push(kb);
const lost = {};
let next = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let j = next++; j < jobs.length; j = next++) {
      const kb = jobs[j];
      const code = `(async () => { throw new Error('crash'); })(); ${garbage(kb)}`;
      let r;
      if (lane === 'runCode') r = await runCode(code, { timeoutMs: 30000, ...limits });
      else {
        const sb = await createSandbox(template ? { template } : {});
        await sb.writeFile('main.js', code);
        r = await sb.exec('main.js', { timeoutMs: 30000, ...limits });
        await sb.destroy();
      }
      if (r.exitCode === 0 && r.stderr === '') lost[kb] = (lost[kb] ?? 0) + 1;
      else if (r.exitCode !== 1) console.error('ODD', kb, r.exitCode, r.termination ?? '');
    }
  }),
);
const at = Object.keys(lost)
  .map(Number)
  .sort((a, b) => a - b);
console.log(
  `${lane} limit ${limitArg}: first lost at ${at[0] ?? '-'} KB;`,
  at.map((k) => `${k}:${lost[k]}`).join(' '),
);
process.exit(0);
