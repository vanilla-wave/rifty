/**
 * Uncaught rejections lost (exit 0, empty stderr) by a sandbox's `exec`, 5 concurrent. From the repository's root, over
 * any built `isolate-host` (its `dist`, with the `guest.js` beside it, of this tree or another):
 *
 *   node docs/backlog/distribution/reference/isolate-host-unhandled-rejection-lost-to-gc/lost.mjs <…/dist/index.js> <mode> [n]
 *
 * - `form` (n 40): the form that lost 40 of 40 over the stream core, `duplex-web-bridge` as the parity lane holds it, among
 *   its 69 neighbours; every ceiling case's count is printed (n rounds).
 * - `sweep` (n 5): an async throw, and one after `await null`, after N KB of garbage, N = 0..2400 by 12, n runs each.
 * - `ordinary` (n 12): eight ordinary programs after 14 preludes, n runs each.
 */
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [dist, mode, count] = process.argv.slice(2);
const n = Number(count ?? { form: 40, sweep: 5, ordinary: 12 }[mode]);
const { createSandbox } = await import(pathToFileURL(resolve(dist)).href);
const THROW = "throw new Error('x');";
const PROGRAMS = {
  reject: "Promise.reject(new Error('x'));",
  asyncThrow: `(async () => { ${THROW} })();`,
  afterAwait: `(async () => { await null; ${THROW} })();`,
  timer: "setTimeout(() => { Promise.reject(new Error('x')); }, 1);",
  requireStream: `const { Readable } = require('stream'); (async () => { for await (const c of Readable.from(['a'])) {} ${THROW} })();`,
  fs: `const fs = require('fs'); (async () => { await fs.promises.writeFile('f', 'x'); ${THROW} })();`,
  typeError: '(async () => { await null; undefined.x; })();',
  pipeline: `const s = require('stream'); (async () => { await require('stream/promises').pipeline(s.Readable.from(['a']), new s.PassThrough().resume()); ${THROW} })();`,
};
/** The cases of `tools/node-parity-runner/cases/stream` whose program ends at a web-stream ceiling: exit 1 and its report. */
const CEILINGS = new Set([
  'duplex-web-bridge',
  'from-web-options',
  'readable-read-hook-contract',
  'readable-refill-terminal',
  'readable-to-web-backpressure',
  'readable-to-web-cancel',
  'readable-to-web-error',
  'readable-to-web',
  'stream-web-module',
  'writable-admission',
  'writable-from-web-errors',
  'writable-from-web',
  'writable-to-web-abort',
  'writable-to-web-errors',
  'writable-to-web',
]);
const garbage = (kb) =>
  `for (let i = 0, x; i < ${kb * 8}; i++) { x = new Array(14).fill(i); globalThis.__x = x; }`;
const kept = (kb) =>
  `globalThis.__k = []; for (let i = 0; i < ${kb * 8}; i++) globalThis.__k.push(new Array(14).fill(i));`;

/** [program, place, code, files]: `counted` ones are expected to fail. */
const rounds = [];
if (mode === 'form') {
  const cases = resolve('tools/node-parity-runner/cases/stream');
  const round = [];
  for (const name of readdirSync(cases))
    if (name.endsWith('.case.ts') && name !== 'pipe-process-stdio-exit.case.ts') {
      const c = (await import(pathToFileURL(`${cases}/${name}`).href)).default;
      round.push([
        name,
        '',
        c.code,
        c.setup?.files ?? {},
        CEILINGS.has(name.replace('.case.ts', '')),
      ]);
    }
  for (let i = 0; i < n; i++) rounds.push(round);
} else if (mode === 'sweep') {
  const round = [];
  for (const name of ['asyncThrow', 'afterAwait'])
    for (let kb = 0; kb <= 2400; kb += 12)
      for (let i = 0; i < n; i++)
        round.push([name, `${kb} KB`, garbage(kb) + PROGRAMS[name], {}, true]);
  rounds.push(round);
} else {
  const preludes = { none: '', g: 'globalThis.__g = 1;' };
  for (const kb of [2, 8, 32, 64, 128, 256, 400, 512, 700]) preludes[`kept ${kb} KB`] = kept(kb);
  for (const kb of [64, 256, 512]) preludes[`garbage ${kb} KB`] = garbage(kb);
  const round = [];
  for (const [name, code] of Object.entries(PROGRAMS))
    for (const [place, prelude] of Object.entries(preludes))
      for (let i = 0; i < n; i++) round.push([name, place, prelude + code, {}, true]);
  rounds.push(round);
}

const lost = {};
let runs = 0;
for (const round of rounds) {
  let next = 0;
  const lane = async () => {
    while (next < round.length) {
      const [name, place, code, files, counted] = round[next++];
      const sandbox = await createSandbox();
      for (const [file, text] of Object.entries(files))
        await sandbox.writeFile(`/workspace/${file}`, text);
      await sandbox.writeFile('/workspace/main.js', code);
      const r = await sandbox.exec('main.js', { timeoutMs: 60_000 });
      await sandbox.destroy();
      if (!counted) continue;
      runs++;
      if (r.exitCode === 0 && r.stderr === '') {
        lost[name] ??= {};
        lost[name][place] = (lost[name][place] ?? 0) + 1;
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, lane));
}
const total = Object.values(lost)
  .flatMap(Object.values)
  .reduce((a, b) => a + b, 0);
console.log(`${mode} n=${n}: ${total} lost of ${runs}`, JSON.stringify(lost));
