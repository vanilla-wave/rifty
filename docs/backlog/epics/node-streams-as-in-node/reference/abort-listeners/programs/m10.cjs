// m10 of packages/isolate-host/tests/fixtures/streams-scenario/m10-abort-order-leak.cjs, same three rows
// plus their mirror and the after-GC lines. Listener counts and heap come from the harness (`al.count`:
// Node's getEventListeners; in Chromium DevTools' getEventListeners over CDP, or Node's kEvents under D;
// `al.heap`: used JS heap after three forced GCs, bytes).
const { Readable, Writable, finished } = require('node:stream');
const sp = require('node:stream/promises');
const e2s = (e) => (e ? `${e.code || e.name}` : 'none');
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const KiB = (n) => `${Math.round(n / 1024)}KiB`;
const rows = [
  [
    'a guest abort listener added after pipeline sees the source destroyed',
    async (L) => {
      const ac = new AbortController();
      const r = new Readable({ read() {} });
      const w = new Writable({
        write(_c, _e, cb) {
          cb();
        },
      });
      sp.pipeline(r, w, { signal: ac.signal }).catch(() => {});
      ac.signal.addEventListener('abort', () => L.push(`guest sees destroyed=${r.destroyed}`));
      ac.abort();
      await settle(20);
    },
  ],
  [
    'a guest abort listener added before pipeline sees the source not yet destroyed',
    async (L) => {
      const ac = new AbortController();
      const r = new Readable({ read() {} });
      const w = new Writable({
        write(_c, _e, cb) {
          cb();
        },
      });
      ac.signal.addEventListener('abort', () => L.push(`guest sees destroyed=${r.destroyed}`));
      sp.pipeline(r, w, { signal: ac.signal }).catch(() => {});
      ac.abort();
      await settle(20);
    },
  ],
  [
    'listeners left on the signal after 10000 completed reduce({signal})',
    async (L, al) => {
      const ac = new AbortController();
      const h0 = await al.heap();
      for (let i = 0; i < 10000; i++)
        await Readable.from([1, 2]).reduce((a, x) => a + x, 0, { signal: ac.signal });
      L.push(`listeners=${await al.count(ac.signal)}`);
      const h1 = await al.heap();
      L.push(`after gc listeners=${await al.count(ac.signal)}`, `heap +${KiB(h1 - h0)}`);
    },
  ],
  [
    'listeners left on the signal after 40000 completed finished(r, {signal})',
    async (L, al) => {
      const ac = new AbortController();
      const h0 = await al.heap();
      for (let i = 0; i < 40000; i++) {
        const r = Readable.from(['x']);
        await new Promise((res) => {
          finished(r, { signal: ac.signal }, () => res());
          r.resume();
        });
      }
      L.push(`listeners=${await al.count(ac.signal)}`);
      const h1 = await al.heap();
      L.push(`heap +${KiB(h1 - h0)}`);
    },
  ],
];
module.exports = async (al) => {
  for (const [name, fn] of rows) {
    const L = [];
    try {
      await Promise.race([fn(L, al), settle(60000).then(() => L.push('no settle in 60s'))]);
    } catch (e) {
      L.push(`threw ${e2s(e)}: ${e.message}`);
    }
    await settle();
    al.out(`${name} => ${L.join(',')}`);
  }
};
