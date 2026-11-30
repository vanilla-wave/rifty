// Lifetime probe (outside review round 2, S3): each row drops one kind of object the C patch could
// hold — a target, a listener, a signal, a weak owner, the objects a saved Event reached, a fired
// `once` callback — and counts how many of 100 survive three forced GCs (WeakRef). Node beside.
// Registrations use the core's options (`al.sym`) where the row says «resisting».
const { Readable, addAbortSignal } = require('node:stream');
const N = 100;
const alive = (refs) => refs.filter((r) => r.deref() !== undefined).length;
const opts = (al, extra = {}, weakOwner = undefined) =>
  al.sym
    ? {
        ...extra,
        [al.sym.resist]: true,
        ...(weakOwner !== undefined ? { [al.sym.weak]: weakOwner } : {}),
      }
    : extra;
const kinds = {
  plain: () => ({}),
  resisting: (al) => opts(al),
  'weak resisting (owner kept)': (al, owner) => opts(al, {}, owner),
  '{signal} (signal kept)': (_al, _o, signal) => ({ signal }),
  'resisting {signal} (signal kept)': (al, _o, signal) => opts(al, { signal }),
};
const rows = [];
for (const [kind, make] of Object.entries(kinds)) {
  rows.push([
    `targets dropped, each with a ${kind} listener`,
    async (L, al) => {
      const owner = {};
      const ac = new AbortController();
      const refs = [];
      for (let i = 0; i < N; i++) {
        const t = new EventTarget();
        t.addEventListener('x', () => {}, make(al, owner, ac.signal));
        refs.push(new WeakRef(t));
      }
      await al.gc();
      L.push(`alive=${alive(refs)}`);
    },
  ]);
  rows.push([
    `${kind} listeners added then removed, target kept, listeners dropped`,
    async (L, al) => {
      const owner = {};
      const ac = new AbortController();
      const t = new EventTarget();
      const refs = [];
      for (let i = 0; i < N; i++) {
        const f = () => {};
        t.addEventListener('x', f, make(al, owner, ac.signal));
        t.removeEventListener('x', f);
        refs.push(new WeakRef(f));
      }
      await al.gc();
      L.push(`alive=${alive(refs)}`, `target=${typeof t}`);
    },
  ]);
}
rows.push(
  [
    'signals dropped, each the {signal} of a listener on a kept target (not aborted)',
    async (L, al) => {
      const t = new EventTarget();
      const refs = [];
      for (let i = 0; i < N; i++) {
        const ac = new AbortController();
        t.addEventListener('x', () => {}, { signal: ac.signal });
        refs.push(new WeakRef(ac.signal));
      }
      await al.gc();
      L.push(`alive=${alive(refs)}`, `target=${typeof t}`);
    },
  ],
  [
    'signals dropped, each the {signal} of a resisting listener on a kept target (not aborted)',
    async (L, al) => {
      const t = new EventTarget();
      const refs = [];
      for (let i = 0; i < N; i++) {
        const ac = new AbortController();
        t.addEventListener('x', () => {}, opts(al, { signal: ac.signal }));
        refs.push(new WeakRef(ac.signal));
      }
      await al.gc();
      L.push(`alive=${alive(refs)}`, `target=${typeof t}`);
    },
  ],
  [
    'weak owners dropped (target kept): owners alive, listeners alive',
    async (L, al) => {
      const t = new EventTarget();
      const owners = [];
      const fs = [];
      for (let i = 0; i < N; i++) {
        const owner = {};
        const f = () => {};
        t.addEventListener('x', f, opts(al, {}, owner));
        owners.push(new WeakRef(owner));
        fs.push(new WeakRef(f));
      }
      await al.gc();
      L.push(`owners=${alive(owners)}`, `listeners=${alive(fs)}`, `target=${typeof t}`);
    },
  ],
  [
    'saved abort Events, streams dropped (addAbortSignal, a guest listener keeps the event)',
    async (L, al) => {
      const saved = [];
      const refs = [];
      for (let i = 0; i < N; i++) {
        const ac = new AbortController();
        const r = addAbortSignal(ac.signal, new Readable({ read() {} }));
        r.on('error', () => {});
        ac.signal.addEventListener('abort', (e) => saved.push(e));
        ac.abort();
        refs.push(new WeakRef(r));
      }
      await new Promise((res) => setTimeout(res, 20));
      await al.gc();
      L.push(`streams alive=${alive(refs)}`, `events kept=${saved.length}`);
    },
  ],
  [
    'saved Events, resisting listeners and their targets dropped after a stopped dispatch',
    async (L, al) => {
      const saved = [];
      const fs = [];
      const ts = [];
      for (let i = 0; i < N; i++) {
        const t = new EventTarget();
        const f = () => {};
        t.addEventListener('x', (e) => {
          saved.push(e);
          e.stopImmediatePropagation();
        });
        t.addEventListener('x', f, opts(al));
        t.dispatchEvent(new Event('x'));
        fs.push(new WeakRef(f));
        ts.push(new WeakRef(t));
      }
      await al.gc();
      L.push(`listeners=${alive(fs)}`, `targets=${alive(ts)}`, `events kept=${saved.length}`);
    },
  ],
  [
    'fired resisting once callbacks, target kept, events kept',
    async (L, al) => {
      const t = new EventTarget();
      const saved = [];
      const fs = [];
      for (let i = 0; i < N; i++) {
        const f = (e) => saved.push(e);
        t.addEventListener('x', f, opts(al, { once: true }));
        fs.push(new WeakRef(f));
      }
      t.dispatchEvent(new Event('x'));
      await al.gc();
      L.push(`callbacks=${alive(fs)}`, `events kept=${saved.length}`, `target=${typeof t}`);
    },
  ],
);
module.exports = async (al) => {
  for (const [name, fn] of rows) {
    const L = [];
    try {
      await fn(L, al);
    } catch (e) {
      L.push(`threw ${e.code || e.name}: ${e.message}`);
    }
    al.out(`${name} => ${L.join(',')}`);
  }
};
