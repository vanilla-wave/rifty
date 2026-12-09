/**
 * The inspector as a holder (mechanism sweep 2026-12-09): bare isolated-vm, an inspector session pausing on uncaught exceptions,
 * at each pause `Runtime.queryObjects(Promise.prototype)` into an object group (`pin`), or the pause alone (`pause`), or none (`off`).
 * From the repository's root:
 *
 *   MODE=off|pause|pin node docs/backlog/distribution/reference/isolate-host-unhandled-rejection-lost-to-gc/inspector.mjs loss|cost
 *
 * `loss`: an async throw then 512 KB, after 0..2400 KB by 48, limit 256: reports lost. `cost`: ms of 1 / 100 / 1000 async throws each
 * handled later in the turn beside 0 / 100k / 1M live objects, limit 512, pauses counted.
 */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const require = createRequire(resolve('packages/isolate-host/package.json'));
const ivm = require('isolated-vm');
const MODE = process.env.MODE ?? 'pin';
const garbage = (kb) =>
  `for (let i = 0, x; i < ${kb * 8}; i++) { x = new Array(14).fill(i); globalThis.__x = x; }`;
async function once(code, limit = 128) {
  let reports = 0;
  let pauses = 0;
  const isolate = new ivm.Isolate({
    memoryLimit: limit,
    inspector: MODE !== 'off',
    onUnhandledRejection: () => reports++,
  });
  const context = await isolate.createContext({ inspector: MODE !== 'off' });
  let session;
  if (MODE !== 'off') {
    session = isolate.createInspectorSession();
    let id = 0;
    const wait = new Map();
    const pin = {}; // Promise.prototype's remote id, set below
    session.onResponse = (n, m) => {
      wait.get(n)?.(JSON.parse(m));
      wait.delete(n);
    };
    const send = (method, params = {}) => {
      const n = ++id;
      return new Promise((res) => {
        wait.set(n, res);
        session.dispatchProtocolMessage(JSON.stringify({ id: n, method, params }));
      });
    };
    const ctx = [];
    session.onNotification = (m) => {
      if (m.startsWith('{"method":"Runtime.executionContextCreated"'))
        ctx.push(JSON.parse(m).params.context);
      if (!m.startsWith('{"method":"Debugger.paused"')) return;
      pauses++;
      if (MODE === 'pin')
        send('Runtime.queryObjects', { prototypeObjectId: pin.proto, objectGroup: 'pin' });
      send('Debugger.resume');
    };
    await send('Runtime.enable');
    await send('Debugger.enable');
    pin.proto = (
      await send('Runtime.evaluate', {
        expression: 'Promise.prototype',
        objectGroup: 'keep',
        contextId: ctx.find((c) => c.name !== 'default')?.id,
      })
    ).result.result.objectId;
    await send('Debugger.setPauseOnExceptions', { state: 'uncaught' });
  }
  const t = performance.now();
  let err = '';
  try {
    await context.eval(code, { timeout: 60000 });
  } catch (e) {
    err = e.message.slice(0, 40);
  }
  const ms = performance.now() - t;
  await new Promise((r) => setTimeout(r, 5));
  session?.dispose();
  if (!isolate.isDisposed) isolate.dispose();
  return { reports, pauses, ms, err };
}
const which = process.argv[2];
if (which === 'loss') {
  // allocAfter at 0..2400 KB prior garbage: how many report
  let lost = 0;
  let n = 0;
  for (let kb = 0; kb <= 2400; kb += 48) {
    const r = await once(
      `${garbage(kb)} globalThis.__x = null; (async () => { throw new Error('x'); })(); ${garbage(512)}`,
      256,
    );
    n++;
    if (r.reports === 0) lost++;
  }
  console.log(MODE, 'allocAfter lost', lost, 'of', n);
} else if (which === 'cost') {
  for (const live of [0, 100, 1000]) {
    const keep = `globalThis.k = []; for (let i = 0; i < ${live * 1000}; i++) globalThis.k.push({ a: i, b: [i] });`;
    for (const k of [1, 100, 1000]) {
      const r = await once(
        `${keep} for (let i = 0; i < ${k}; i++) { const p = (async () => { throw new Error('x' + i); })(); p.catch(() => {}); }`,
        512,
      );
      console.log(
        MODE,
        `live ${live}k objs, ${k} handled-later rejections:`,
        r.ms.toFixed(1),
        'ms',
        'pauses',
        r.pauses,
        'reports',
        r.reports,
        r.err,
      );
    }
  }
}
process.exit(0);
