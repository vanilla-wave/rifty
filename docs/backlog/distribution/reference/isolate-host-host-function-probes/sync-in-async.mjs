// Probe (research.md, blocking form): isolated-vm 7.0.2 applySyncPromise called from guest code after an
// await, inside a promise callback and inside a timer callback; and a guest error thrown by the host side.
// Usage: node --no-node-snapshot sync-in-async.mjs <packages/isolate-host dir>
import { createRequire } from 'node:module';
const require = createRequire(`${process.argv[2]}/`);
const ivm = require('isolated-vm');

const isolate = new ivm.Isolate({ memoryLimit: 64 });
const context = await isolate.createContext();
const g = context.global;
await g.set(
  '__sync',
  new ivm.Reference(async (x) => {
    await new Promise((r) => setTimeout(r, 20));
    if (x === 'deny') throw Object.assign(new Error('host not allowed'), { code: 'E_DENIED' });
    return `answer:${x}`;
  }),
);
const SYNC =
  'const hostSync = (x) => __sync.applySyncPromise(undefined, [x], { arguments: { copy: true } });';
await context.eval(SYNC);
const cases = {
  'top level': `hostSync('a')`,
  'after an await': `(async () => { await null; return hostSync('b'); })()`,
  'in a then callback': `Promise.resolve().then(() => hostSync('c'))`,
  'host error': `(() => { try { hostSync('deny'); } catch (e) { return JSON.stringify({ name: e.name, message: e.message, code: e.code, hostPathInStack: /sync-in-async/.test(String(e.stack)) }); } })()`,
};
for (const [name, code] of Object.entries(cases)) {
  try {
    console.log(name.padEnd(20), await context.eval(code, { promise: true, copy: true }));
  } catch (e) {
    console.log(name.padEnd(20), 'THROWS', e.message);
  }
}
// From a callback the host invokes later (the shape a guest timer callback has in rifty: GuestEntry.fire).
await context.eval(`globalThis.__tick = () => hostSync('d');`);
const tick = await g.get('__tick', { reference: true });
const fromTimer = await new Promise((resolve) =>
  setTimeout(
    () =>
      tick
        .apply(undefined, [], { result: { copy: true } })
        .then(resolve, (e) => resolve(`THROWS ${e.message}`)),
    10,
  ),
);
console.log('from a host timer'.padEnd(20), fromTimer);
isolate.dispose();
