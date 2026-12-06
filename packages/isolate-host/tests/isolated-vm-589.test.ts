/**
 * Ceiling pin, laverdet/isolated-vm#589: isolated-vm records an unhandled rejection by weak handle
 * and reports it at its task's end, so a GC in between loses the report of a promise nobody holds.
 * Bare isolated-vm (no rifty) in a `node --expose-gc` child; the isolate's own `gc()` runs a few
 * microtasks after the rejection, before the epilogue (in the next microtask it is too early).
 * Controls: the same program holding the promise, and unheld without `gc()`, report every run.
 * The day an isolated-vm release fixes #589 the unheld arm reports too and this goes red: bump the
 * pin, delete `backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc`.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const RUNS = 200;
const REJECT = "Promise.resolve().then(() => { throw new Error('x'); })";
const GC =
  'Promise.resolve().then(() => 0).then(() => 0).then(() => { gc(); globalThis.gcRan = true; });';
// One fresh isolate a run. A held sentinel rejected in a later task orders the reports: one of
// the program's own would reach the callback before it.
const PROBE = `const ivm = require('isolated-vm');
async function arm(code) {
  let reports = 0, gcRan = 0;
  for (let i = 0; i < ${RUNS}; i++) {
    let sentinel;
    const seen = new Promise((resolve) => (sentinel = resolve));
    const isolate = new ivm.Isolate({
      onUnhandledRejection: (e) => (String(e).includes('sentinel') ? sentinel() : (reports += 1)),
    });
    const context = isolate.createContextSync();
    context.evalSync(code);
    if (context.evalSync('globalThis.gcRan === true')) gcRan += 1;
    context.evalSync("globalThis.s = Promise.reject(new Error('sentinel'));");
    await seen;
    isolate.dispose();
  }
  return { reports, gcRan };
}
(async () => {
  const arms = {
    unheld: await arm(${JSON.stringify(`${REJECT}; ${GC}`)}),
    held: await arm(${JSON.stringify(`globalThis.p = ${REJECT}; ${GC}`)}),
    unheldNoGc: await arm(${JSON.stringify(`${REJECT};`)}),
  };
  console.log(JSON.stringify(arms));
})();`;

it('isolated-vm#589: a GC before the task epilogue loses an unheld rejection’s report', () => {
  const r = spawnSync(process.execPath, ['--expose-gc', '-e', PROBE], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
  });
  expect(r.stderr).toBe('');
  expect(JSON.parse(r.stdout)).toEqual({
    unheld: { reports: 0, gcRan: RUNS },
    held: { reports: RUNS, gcRan: RUNS },
    unheldNoGc: { reports: RUNS, gcRan: 0 },
  });
});
