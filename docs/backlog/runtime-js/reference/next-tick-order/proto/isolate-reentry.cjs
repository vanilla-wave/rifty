// Throwaway: candidate B's isolate half on bare isolated-vm (no rifty): the guest queues ticks; a tick
// queued outside a callback scope waits for the checkpoint, which isolated-vm runs when the host's
// call returns; the host then re-enters (`drain`) until no tick is left — Node's
// processTicksAndRejections split across the host boundary. Rows + the await-on-tick loop's cost per
// re-entry mode. usage: node isolate-reentry.cjs <isolated-vm dir>
const ivm = require(process.argv[2]);
const GUEST = `
  globalThis.queueMicrotask = (f) => { Promise.resolve().then(f); };
  const q = []; let head = 0; let scope = 0;
  const drain = () => { scope++; try { while (head < q.length) { const t = q[head++]; t.fn(...t.args); } } finally { q.length = head = 0; scope--; } };
  globalThis.nextTick = (fn, ...args) => { q.push({ fn, args }); };
  // a host delivery: the callback, then its ticks before its microtasks (callback scope)
  globalThis.deliver = (src) => { scope++; try { (0, eval)(src); } finally { scope--; } drain(); return head < q.length || q.length > 0; };
  globalThis.reenter = () => { const had = q.length > 0; drain(); return had; };
  globalThis.pending = () => q.length > 0;
  globalThis.out = [];
`;
const programs = {
  'top-then-first':
    "Promise.resolve().then(() => out.push('p')); queueMicrotask(() => out.push('q')); nextTick(() => out.push('t'));",
  'in-promise-job':
    "Promise.resolve().then(() => { out.push('p1'); nextTick(() => out.push('t')); Promise.resolve().then(() => out.push('p2')).then(() => out.push('p3')); });",
  'after-await':
    "(async () => { await null; out.push('a1'); nextTick(() => out.push('t')); await null; out.push('a2'); await null; out.push('a3'); })();",
  nested:
    "nextTick(() => { out.push('t1'); Promise.resolve().then(() => { out.push('p1'); nextTick(() => { out.push('t2'); Promise.resolve().then(() => out.push('p2')); }); Promise.resolve().then(() => out.push('p1b')); }); }); Promise.resolve().then(() => out.push('p0'));",
  'await-tick-1e4':
    "(async () => { const t = Date.now(); for (let i = 0; i < 1e4; i++) await new Promise((r) => nextTick(r)); out.push('done'); })();",
};
(async () => {
  for (const mode of ['applySync', 'apply']) {
    for (const [name, src] of Object.entries(programs)) {
      const iso = new ivm.Isolate({ memoryLimit: 64 });
      const ctx = iso.createContextSync();
      ctx.evalSync(GUEST);
      const deliver = ctx.global.getSync('deliver', { reference: true });
      const reenter = ctx.global.getSync('reenter', { reference: true });
      const _pending = ctx.global.getSync('pending', { reference: true });
      const t = process.hrtime.bigint();
      let n = 0;
      if (mode === 'applySync') {
        deliver.applySync(undefined, [src]);
        while (reenter.applySync(undefined, [])) n++;
      } else {
        await deliver.apply(undefined, [src]);
        while (await reenter.apply(undefined, [])) n++;
      }
      const ms = Number(process.hrtime.bigint() - t) / 1e6;
      console.log(
        `${mode}\t${name}\t${ctx.evalSync('out.join()')}\t${n} re-entries\t${ms.toFixed(1)} ms`,
      );
      iso.dispose();
    }
  }
})();
