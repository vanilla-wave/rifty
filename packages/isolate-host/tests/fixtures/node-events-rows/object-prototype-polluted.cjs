// Object.prototype polluted with one descriptor key at a time (PR #482 review round 1, S2): Node's
// events on/once/addAbortListener/emit, and the name descriptors of functions made at call time.
const EE = require('node:events');
const log = (...a) => console.log(...a);
const { defineProperty: dp, getOwnPropertyDescriptor: gopd } = Object;
const { stringify } = JSON;
// `Object.prototype` polluted with one descriptor key at a time; `get` first, so the modules Node's
// events loads lazily (`FixedQueue` for `on`, `EventEmitterAsyncResource`, …) load under it.
const KEYS = [
  ['get', () => {}],
  ['set', () => {}],
  ['value', 1],
  ['writable', true],
  ['enumerable', true],
  ['configurable', false],
];
const desc = (o, k) => {
  const d = gopd(o, k);
  return d === undefined ? 'none' : `${d.writable}/${d.enumerable}/${d.configurable}`;
};
(async () => {
  for (const [key, value] of KEYS) {
    // Synchronous inside the polluted window (rifty's keepalive state, made lazily under it, ends an
    // isolate guest: backlog runtime-js/post-guest-paths-use-replaceable-intrinsics); promises settle after it.
    const out = [];
    const row = (name, f) => {
      try {
        const v = f();
        out.push(
          v instanceof Promise
            ? v.then((r) => `${name}=${stringify(r)}`)
            : `${name}=${stringify(v)}`,
        );
      } catch (e) {
        out.push(`${name} throws ${e.message.slice(0, 60)}`);
      }
    };
    dp(Object.prototype, key, { value, writable: true, enumerable: false, configurable: true });
    try {
      const e = new EE();
      row('on', () => {
        const it = EE.on(e, 'x');
        e.emit('x', 1);
        return `${it.next.name} ${desc(it.next, 'name')}`;
      });
      row('once', () => {
        const p = EE.once(e, 'y');
        const r = e.rawListeners('y')[0].listener;
        const d = `${r.name} ${desc(r, 'name')}`;
        e.emit('y', 2);
        return p.then((v) => [d, v]);
      });
      row('addAbortListener', () => {
        const ac = new AbortController();
        const d = EE.addAbortListener(ac.signal, () => {});
        return typeof d[Symbol.dispose];
      });
      row('emit', () => {
        let n = 0;
        e.on('z', () => n++);
        e.once('z', () => n++);
        e.emit('z');
        e.emit('z');
        return n;
      });
      row('once wrapper', () => {
        const f = () => {};
        e.once('w', f);
        return `${e.rawListeners('w')[0].name} ${desc(e.rawListeners('w')[0], 'name')}`;
      });
      row('EventEmitterAsyncResource', () =>
        new EE.EventEmitterAsyncResource({ name: 'r' }).emit('q'),
      );
      row('invalid listener', () => e.on('v', 1));
    } finally {
      delete Object.prototype[key];
    }
    log(`Object.prototype.${key}: ${(await Promise.all(out)).join('; ')}`);
  }
  // After the pollution is gone, every path works (no module left half-built).
  const e = new EE();
  const it = EE.on(e, 'x');
  e.emit('x', 1);
  log('after', (await it.next()).value[0], typeof EE.EventEmitterAsyncResource);
})();
