// Probe (goal isolate-host-guest-calls-host-functions): isolated-vm 7.0.2 — how a guest can call an async host function (promise vs blocking), what values cross, dispose with a call in flight.
import { createRequire } from 'node:module';
const require = createRequire(`${process.argv[2]}/`);
const ivm = require('isolated-vm');
const log = (...a) => console.log(...a);
process.on('unhandledRejection', (e) => console.log('   HOST unhandledRejection:', e.message));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function fresh() {
  const isolate = new ivm.Isolate({ memoryLimit: 64 });
  const context = await isolate.createContext();
  await context.global.set('log', new ivm.Callback((s) => console.log('   guest:', s)));
  return { isolate, context };
}

// A1 — promise shape. (a) Callback {async:true} over an async host fn; (b) guest-side Reference.apply with result.promise
{
  const { isolate, context } = await fresh();
  await context.global.set('hostAsyncCb', new ivm.Callback(async (x) => x, { async: true }));
  const r = await context.eval(
    `hostAsyncCb('hi').then((v) => 'resolved ' + v, (e) => 'rejected: ' + e.message)`,
    { promise: true },
  );
  log('A1a Callback {async:true} over an async host fn:', r);
  isolate.dispose();
}
{
  const { isolate, context } = await fresh();
  let calls = 0;
  await context.global.set(
    'hostRef',
    new ivm.Reference(async (x) => {
      calls++;
      await wait(50);
      return { echo: x, n: 1 };
    }),
  );
  const r = await context.eval(
    `(async () => { const p = hostRef.apply(undefined, ['hi'], { arguments: { copy: true }, result: { promise: true, copy: true } }); const t = typeof p.then; const v = await p; return JSON.stringify({ t, v }); })()`,
    { promise: true },
  );
  log('A1b guest Reference.apply result.promise:', r, 'calls', calls);
  isolate.dispose();
}

// A2 — values: what a Callback copies guest→host and host→guest
{
  const { isolate, context } = await fresh();
  const seen = [];
  await context.global.set(
    'hostTake',
    new ivm.Callback((v) => {
      seen.push(
        `${Object.prototype.toString.call(v)}:${
          v instanceof Uint8Array
            ? `U8 ${v.length}`
            : (
                () => {
                  try {
                    return JSON.stringify(v);
                  } catch {
                    return v && v.self === v ? 'cycle kept' : String(v);
                  }
                }
              )()
        }`,
      );
      return v;
    }),
  );
  const cases = [
    '1',
    "'s'",
    '{a:{b:[1,2]}}',
    'new Uint8Array([1,2,3])',
    'new Date(0)',
    'new Map([[1,2]])',
    '(() => 1)',
    '({ get g() { log("getter ran in host call"); return 1; } })',
    'new Proxy({}, {})',
    '(() => { const o = {}; o.self = o; return o; })()',
    'new Error("e")',
    'Symbol("x")',
    '10n',
  ];
  for (const c of cases) {
    try {
      const r = await context.eval(
        `{ const r = hostTake(${c}); typeof r === 'object' && r !== null ? Object.prototype.toString.call(r) : typeof r }`,
      );
      log('A2 guest→host', c.padEnd(48), '→ ok, host saw', seen.at(-1), '| back in guest', r);
    } catch (e) {
      log('A2 guest→host', c.padEnd(48), '→ THROWS', String(e.message).slice(0, 90));
    }
  }
  isolate.dispose();
}

// A3 — host throws: what the guest sees
{
  const { isolate, context } = await fresh();
  await context.global.set(
    'hostThrow',
    new ivm.Reference(async () => {
      const e = new Error('db down');
      e.code = 'E_DB';
      throw e;
    }),
  );
  const r = await context.eval(
    `hostThrow.apply(undefined, [], { result: { promise: true, copy: true } }).then(() => 'resolved', (e) => JSON.stringify({ ctor: e.constructor.name, msg: e.message, code: e.code, stackHasHostFrame: /ivm-shapes/.test(String(e.stack)) }))`,
    { promise: true },
  );
  log('A3 host throw →', r);
  isolate.dispose();
}

// A4 — blocking shape: Reference.applySyncPromise from the guest; a host timer firing into the isolate meanwhile
{
  const { isolate, context } = await fresh();
  const order = [];
  await context.global.set(
    'hostRef',
    new ivm.Reference(async (ms) => {
      order.push('host fn start');
      await wait(ms);
      order.push('host fn end');
      return 'value';
    }),
  );
  await context.global.set('mark', new ivm.Callback((s) => order.push(s)));
  const ping = await context.eval(`(function ping() { mark('guest ping ran'); })`, {
    reference: true,
  });
  setTimeout(() => {
    order.push('host timer due');
    ping.apply(undefined, []).then(() => order.push('ping settled'));
  }, 20);
  const t0 = Date.now();
  const r = await context.eval(
    `{ const v = hostRef.applySyncPromise(undefined, [200]); mark('guest got ' + v); v }`,
  );
  order.push(`eval returned after ${Date.now() - t0}ms`);
  await wait(50);
  log('A4 applySyncPromise:', r, '| order:', order.join(' → '));
  isolate.dispose();
}

// A5 — dispose while the guest is blocked in applySyncPromise on a host promise that never settles
{
  const { isolate, context } = await fresh();
  await context.global.set('hostRef', new ivm.Reference(() => new Promise(() => {})));
  const t0 = Date.now();
  const run = context.eval('hostRef.applySyncPromise(undefined, [])').then(
    () => 'resolved',
    (e) => `rejected: ${e.message}`,
  );
  await wait(100);
  isolate.dispose();
  const out = await Promise.race([run, wait(3000).then(() => 'STILL PENDING after 3 s')]);
  log('A5 dispose during blocking call →', out, `(${Date.now() - t0} ms)`);
  const { isolate: i2, context: c2 } = await fresh();
  log('A5 next isolate in the same process:', await c2.eval('1+1'));
  i2.dispose();
}

// A6 — dispose while the guest awaits an async Callback; the host settles afterwards
{
  const { isolate, context } = await fresh();
  let settle;
  await context.global.set(
    'hostRef',
    new ivm.Reference(
      () =>
        new Promise((r) => {
          settle = r;
        }),
    ),
  );
  const run = context
    .eval(
      `hostRef.apply(undefined, [], { result: { promise: true, copy: true } }).then(() => 'guest saw it')`,
      { promise: true },
    )
    .then(
      (v) => v,
      (e) => `rejected: ${e.message}`,
    );
  await wait(50);
  isolate.dispose();
  log('A6 dispose with an async call pending →', await run);
  settle('late');
  await wait(50);
  log('A6 host settled after dispose: process alive');
}

// A7 — the isolate's wall-clock vs CPU: blocked time is not CPU time
{
  const { isolate, context } = await fresh();
  await context.global.set(
    'hostRef',
    new ivm.Reference(async () => {
      await wait(300);
      return 1;
    }),
  );
  await context.eval('hostRef.applySyncPromise(undefined, [])');
  log(
    'A7 after a 300 ms blocking call: isolate cpuTime',
    Number(isolate.cpuTime) / 1e6,
    'ms, wallTime',
    Number(isolate.wallTime) / 1e6,
    'ms',
  );
  isolate.dispose();
}
