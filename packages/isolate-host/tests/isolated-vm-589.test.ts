/**
 * Ceiling pin, laverdet/isolated-vm#589: isolated-vm records an unhandled rejection by weak handle
 * and reports it at its task's end, so a GC in between loses the report of a promise nobody holds.
 * Bare isolated-vm (no rifty) in a `node --expose-gc` child; the isolate's own `gc()` runs a few
 * microtasks after the rejection, before the epilogue. Controls, each reporting every run: the same
 * program holding the promise, and the same microtask chain unheld without `gc()`.
 * The day an isolated-vm release fixes #589 the unheld arm should report too and this go red (not
 * tried with a fixed addon): bump the pin, delete
 * `backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc`.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const RUNS = 200;
const REJECT = "Promise.resolve().then(() => { throw new Error('x'); })";
/** `ran`: the chain's last microtask ran, after `gc()` returned when `body` calls it. */
const chain = (body: string): string =>
  `Promise.resolve().then(() => 0).then(() => 0).then(() => { ${body} globalThis.ran = true; });`;
// One fresh isolate a run. A held sentinel rejected in a later task orders the reports: one of
// the program's own would reach the callback before it.
const PROBE = `const ivm = require('isolated-vm');
async function arm(code) {
  let reports = 0, ran = 0;
  for (let i = 0; i < ${RUNS}; i++) {
    let sentinel;
    const seen = new Promise((resolve) => (sentinel = resolve));
    const isolate = new ivm.Isolate({
      onUnhandledRejection: (e) => (String(e).includes('sentinel') ? sentinel() : (reports += 1)),
    });
    const context = isolate.createContextSync();
    context.evalSync(code);
    if (context.evalSync('globalThis.ran === true')) ran += 1;
    context.evalSync("globalThis.s = Promise.reject(new Error('sentinel'));");
    await seen;
    isolate.dispose();
  }
  return { reports, ran };
}
(async () => {
  const arms = {
    unheld: await arm(${JSON.stringify(`${REJECT}; ${chain('gc();')}`)}),
    held: await arm(${JSON.stringify(`globalThis.p = ${REJECT}; ${chain('gc();')}`)}),
    unheldNoGc: await arm(${JSON.stringify(`${REJECT}; ${chain('')}`)}),
  };
  console.log(JSON.stringify(arms));
})();`;

it('isolated-vm#589: a GC before the task epilogue loses an unheld rejection’s report', () => {
  const r = spawnSync(process.execPath, ['--expose-gc', '-e', PROBE], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
    // A hung addon fails here instead of blocking the worker past vitest's own timeout.
    timeout: 30_000,
  });
  expect(r.stderr).toBe('');
  expect(r.status).toBe(0);
  expect(JSON.parse(r.stdout)).toEqual({
    unheld: { reports: 0, ran: RUNS },
    held: { reports: RUNS, ran: RUNS },
    unheldNoGc: { reports: RUNS, ran: RUNS },
  });
});
