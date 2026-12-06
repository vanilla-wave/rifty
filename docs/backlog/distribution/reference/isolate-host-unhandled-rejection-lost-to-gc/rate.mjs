/**
 * Crashes lost (exit 0, empty stderr) by ordinary programs, `exec` and `runCode`, no forced GC. From the repository's root,
 * over a built `isolate-host` (`pnpm --filter @riftydev/isolate-host build`):
 *
 *   node docs/backlog/distribution/reference/isolate-host-unhandled-rejection-lost-to-gc/rate.mjs <…/dist/index.js> <mode> <n> [concurrency]
 *
 * - `base`: each shape with nothing allocated first, n runs a lane.
 * - `sweep` / `fine`: N KB of escaping garbage first, N = 0..2400 by 48 / by 12, n runs a point.
 * - `points`: N = 144, 1440, 1488 (the places `asyncMain` lost at, 2026-12-06).
 * - `ws`: the zlib scenario's `6-ws.js` as written (its fixture, `lib.js`, root `ws`), `exec` only, n runs.
 * `ONLY=<shape,…>` narrows the shapes. Prints lost/runs per shape and lane, and the N of each loss.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [dist, mode, nArg, concArg] = process.argv.slice(2);
const { createSandbox, runCode } = await import(pathToFileURL(resolve(dist)).href);
const n = Number(nArg);
const conc = Number(concArg ?? 5);
// Garbage the program allocates first (escaping, so no optimizer drops it), in KB.
const garbage = (kb) =>
  kb === 0
    ? ''
    : `for (let i = 0, x; i < ${kb * 8}; i++) { x = new Array(14).fill(i); globalThis.__x = x; } globalThis.__x = null;`;
const ALL = {
  asyncMain: (pre) => `${pre} async function main() { throw new Error('crash'); } main();`,
  jsonMain: (pre, mb = 2) =>
    `${pre} async function main() { const text = JSON.stringify(Array.from({ length: ${Math.round(mb * 20000)} }, (_, i) => ({ id: i, name: 'item-' + i, tags: ['a', 'b'] }))); const rows = JSON.parse(text).map((r) => r.id * 2); console.log('rows', rows.length); throw new Error('crash'); } main();`,
  asyncMainNotLast: (pre) =>
    `${pre} async function main() { throw new Error('crash'); } main(); console.log('started');`,
  handler: (pre) =>
    `${pre} const EventEmitter = require('events'); const server = new EventEmitter(); server.on('request', (req) => { if (!req.ok) Promise.reject(new Error('bad request')); }); setTimeout(() => server.emit('request', { ok: false }), 1);`,
};
const SHAPES = Object.fromEntries(
  Object.entries(ALL).filter(([k]) => !process.env.ONLY || process.env.ONLY.split(',').includes(k)),
);
const jobs = [];
// `6-ws.js` with its files: rifty's `NotImplementedError` (zlib.createDeflateRaw) thrown in ws, rejecting an unheld async IIFE.
const wsFiles = () => {
  const fixture = 'packages/isolate-host/tests/fixtures/zlib-scenario';
  const files = ['6-ws.js', 'lib.js'].map((f) => [f, readFileSync(join(fixture, f))]);
  const ws = dirname(createRequire(resolve('package.json')).resolve('ws/package.json'));
  for (const e of readdirSync(ws, { recursive: true, withFileTypes: true }))
    if (e.isFile())
      files.push([
        `node_modules/ws/${relative(ws, join(e.parentPath, e.name))}`,
        readFileSync(join(e.parentPath, e.name)),
      ]);
  return files;
};
if (mode === 'ws') {
  const files = wsFiles();
  for (let i = 0; i < n; i++) jobs.push(['ws6', 0, 'exec', null, files]);
}
const kbs =
  mode === 'sweep'
    ? Array.from({ length: 51 }, (_, i) => i * 48)
    : mode === 'fine'
      ? Array.from({ length: 201 }, (_, i) => i * 12)
      : mode === 'points'
        ? [144, 1440, 1488]
        : mode === 'ws'
          ? []
          : [0];
for (const [name, shape] of Object.entries(SHAPES))
  for (const kb of kbs)
    for (let i = 0; i < n; i++)
      for (const lane of ['exec', 'runCode']) jobs.push([name, kb, lane, shape(garbage(kb))]);
const stat = {};
let next = 0;
await Promise.all(
  Array.from({ length: conc }, async () => {
    for (let j = next++; j < jobs.length; j = next++) {
      const [name, kb, lane, code, files] = jobs[j];
      let r;
      if (lane === 'exec') {
        const sb = await createSandbox();
        try {
          if (files) for (const [path, data] of files) await sb.writeFile(path, data);
          else await sb.writeFile('main.js', code);
          r = await sb.exec(files ? '6-ws.js' : 'main.js', { timeoutMs: 30000 });
        } finally {
          await sb.destroy();
        }
      } else r = await runCode(code, { timeoutMs: 30000 });
      const k = `${name} ${lane}`;
      stat[k] ??= { runs: 0, lost: 0, at: [] };
      stat[k].runs++;
      if (r.exitCode === 0 && r.stderr === '') {
        stat[k].lost++;
        stat[k].at.push(kb);
      } else if (r.exitCode !== 1) console.error('ODD', k, kb, r.exitCode, r.stderr.slice(0, 100));
    }
  }),
);
for (const [k, v] of Object.entries(stat))
  console.log(
    k,
    `${v.lost}/${v.runs}`,
    v.at.length ? `KB ${[...new Set(v.at)].sort((a, b) => a - b).join(',')}` : '',
  );
