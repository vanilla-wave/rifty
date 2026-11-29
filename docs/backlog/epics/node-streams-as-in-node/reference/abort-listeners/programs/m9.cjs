// m9 of packages/isolate-host/tests/fixtures/streams-scenario/m9-abort-stop-propagation.cjs, same rows,
// as a function of the probe harness `al` (README): a guest listener that stops immediate propagation
// on 'abort' must not hide the abort from the stream core (Node: kResistStopPropagation).
const { Readable, Writable, finished, addAbortSignal } = require('node:stream');
const sp = require('node:stream/promises');
const e2s = (e) => (e ? `${e.code || e.name}` : 'none');
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const stopper = (ac) => ac.signal.addEventListener('abort', (e) => e.stopImmediatePropagation());
const endless = () =>
  Readable.from(
    (async function* () {
      for (;;) {
        yield 1;
        await settle(5);
      }
    })(),
  );
const race = (p) => Promise.race([p, settle(500).then(() => 'pending')]);
const rows = [
  [
    'promises.pipeline(r, w, {signal}), abort after a stopping listener',
    async (L) => {
      const ac = new AbortController();
      stopper(ac);
      const r = new Readable({ read() {} });
      const w = new Writable({
        write(_c, _e, cb) {
          cb();
        },
      });
      const p = sp.pipeline(r, w, { signal: ac.signal }).then(
        () => 'resolved',
        (e) => e2s(e),
      );
      setTimeout(() => ac.abort(), 5);
      L.push(await race(p), `destroyed=${r.destroyed}/${w.destroyed}`);
    },
  ],
  [
    'finished(r, {signal}) after a stopping listener',
    async (L) => {
      const ac = new AbortController();
      stopper(ac);
      const r = new Readable({ read() {} });
      const p = new Promise((res) => finished(r, { signal: ac.signal }, (e) => res(e2s(e))));
      setTimeout(() => ac.abort(), 5);
      L.push(await race(p));
    },
  ],
  [
    'addAbortSignal(signal, r) after a stopping listener',
    async (L) => {
      const ac = new AbortController();
      stopper(ac);
      const r = addAbortSignal(ac.signal, new Readable({ read() {} }));
      r.on('error', (e) => L.push(`error ${e2s(e)}`));
      ac.abort();
      await settle(20);
      L.push(`destroyed=${r.destroyed}`);
    },
  ],
  [
    'readable.map(fn, {signal}) after a stopping listener',
    async (L) => {
      const ac = new AbortController();
      stopper(ac);
      const it = endless().map((x) => x, { signal: ac.signal });
      setTimeout(() => ac.abort(), 20);
      const p = (async () => {
        try {
          for await (const _ of it);
          return 'ended';
        } catch (e) {
          return e2s(e);
        }
      })();
      L.push(await race(p));
    },
  ],
  [
    'readable.reduce(fn, init, {signal}) after a stopping listener',
    async (L) => {
      const ac = new AbortController();
      stopper(ac);
      const p = endless()
        .reduce((a, x) => a + x, 0, { signal: ac.signal })
        .then(
          () => 'resolved',
          (e) => e2s(e),
        );
      setTimeout(() => ac.abort(), 20);
      L.push(await race(p));
    },
  ],
  // Not in the fixture: map without a signal (Node's map calls AbortSignal.any unconditionally).
  [
    'readable.map(fn) without a signal',
    async (L) => {
      try {
        const out = await Readable.from([1, 2])
          .map((x) => x * 2)
          .toArray();
        L.push(`ok ${out.join('+')}`);
      } catch (e) {
        L.push(`threw ${e.name}: ${e.message}`);
      }
    },
  ],
];
module.exports = async (al) => {
  for (const [name, fn] of rows) {
    const L = [];
    try {
      await Promise.race([fn(L), settle(3000).then(() => L.push('no settle in 3s'))]);
    } catch (e) {
      L.push(`threw ${e2s(e)}`);
    }
    await settle();
    al.out(`${name} => ${L.join(',')}`);
  }
};
