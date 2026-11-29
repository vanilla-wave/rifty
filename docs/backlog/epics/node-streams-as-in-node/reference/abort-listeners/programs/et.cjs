// EventTarget semantics a guest sees, with and without the core's two options (`al.sym`: the symbols
// the variant's `internal/event_target` gives the core; Node's own in Node; null for today). Rows
// with `R` use the resist option; without `al.sym` they add R plainly (what the host sees anyway).
const settle = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const resistOpts = (al, extra = {}) => (al.sym ? { ...extra, [al.sym.resist]: true } : extra);
const ev = (type = 'x') => new Event(type);
const rows = [
  [
    'order: L1, resisting R, L2 on abort',
    (L, al) => {
      const ac = new AbortController();
      ac.signal.addEventListener('abort', () => L.push('L1'));
      ac.signal.addEventListener('abort', () => L.push('R'), resistOpts(al));
      ac.signal.addEventListener('abort', () => L.push('L2'));
      ac.abort();
    },
  ],
  [
    'L1 stops immediate propagation, then resisting R, then L2',
    (L, al) => {
      const ac = new AbortController();
      ac.signal.addEventListener('abort', (e) => {
        L.push('L1 stop');
        e.stopImmediatePropagation();
        L.push('L1 after stop');
      });
      ac.signal.addEventListener('abort', () => L.push('R'), resistOpts(al));
      ac.signal.addEventListener('abort', () => L.push('L2'));
      ac.abort();
      L.push('after abort()');
    },
  ],
  [
    'resisting R before a stopping L1, then L2',
    (L, al) => {
      const ac = new AbortController();
      ac.signal.addEventListener('abort', () => L.push('R'), resistOpts(al));
      ac.signal.addEventListener('abort', (e) => {
        L.push('L1 stop');
        e.stopImmediatePropagation();
      });
      ac.signal.addEventListener('abort', () => L.push('L2'));
      ac.abort();
    },
  ],
  [
    'resisting once R on an EventTarget, stopped, two dispatches',
    (L, al) => {
      const t = new EventTarget();
      t.addEventListener('x', (e) => e.stopImmediatePropagation());
      t.addEventListener('x', () => L.push('R'), resistOpts(al, { once: true }));
      t.dispatchEvent(ev());
      t.dispatchEvent(ev());
      L.push('done');
    },
  ],
  [
    'resisting R with {signal}, that signal aborted, stopped dispatch',
    (L, al) => {
      const t = new EventTarget();
      const off = new AbortController();
      t.addEventListener('x', (e) => e.stopImmediatePropagation());
      t.addEventListener('x', () => L.push('R'), resistOpts(al, { signal: off.signal }));
      off.abort();
      t.dispatchEvent(ev());
      L.push('done');
    },
  ],
  [
    'resisting R removed by removeEventListener, stopped dispatch',
    (L, al) => {
      const t = new EventTarget();
      const R = () => L.push('R');
      t.addEventListener('x', (e) => e.stopImmediatePropagation());
      t.addEventListener('x', R, resistOpts(al));
      t.removeEventListener('x', R);
      t.dispatchEvent(ev());
      L.push('done');
    },
  ],
  [
    'resisting capture R removed without capture, then with capture',
    (L, al) => {
      const t = new EventTarget();
      const R = () => L.push('R');
      t.addEventListener('x', (e) => e.stopImmediatePropagation());
      t.addEventListener('x', R, resistOpts(al, { capture: true }));
      t.removeEventListener('x', R);
      t.dispatchEvent(ev());
      t.removeEventListener('x', R, { capture: true });
      t.dispatchEvent(ev());
      L.push('done');
    },
  ],
  [
    'same resisting listener added twice',
    (L, al) => {
      const t = new EventTarget();
      const R = () => L.push('R');
      t.addEventListener('x', R, resistOpts(al));
      t.addEventListener('x', R, resistOpts(al));
      t.dispatchEvent(ev());
    },
  ],
  [
    'resisting handleEvent object, stopped dispatch, this',
    (L, al) => {
      const t = new EventTarget();
      const obj = {
        handleEvent(e) {
          L.push(`R this=obj:${this === obj} current=t:${e.currentTarget === t}`);
        },
      };
      t.addEventListener('x', (e) => e.stopImmediatePropagation());
      t.addEventListener('x', obj, resistOpts(al));
      t.dispatchEvent(ev());
    },
  ],
  [
    'a plain listener added during dispatch',
    (L) => {
      const t = new EventTarget();
      t.addEventListener('x', () => {
        L.push('L1');
        t.addEventListener('x', () => L.push('added'));
      });
      t.dispatchEvent(ev());
      L.push('second');
      t.dispatchEvent(ev());
    },
  ],
  [
    'a plain listener removed during dispatch',
    (L) => {
      const t = new EventTarget();
      const L2 = () => L.push('L2');
      t.addEventListener('x', () => {
        L.push('L1');
        t.removeEventListener('x', L2);
      });
      t.addEventListener('x', L2);
      t.dispatchEvent(ev());
    },
  ],
  [
    'dispatchEvent of the event being dispatched',
    (L) => {
      const t = new EventTarget();
      t.addEventListener('x', (e) => {
        try {
          t.dispatchEvent(e);
          L.push('reentered');
        } catch (err) {
          L.push(`threw ${err.code || err.name}`);
        }
      });
      t.dispatchEvent(ev());
    },
  ],
  [
    'stopImmediatePropagation hides later plain listeners',
    (L) => {
      const t = new EventTarget();
      t.addEventListener('x', (e) => {
        L.push('L1');
        e.stopImmediatePropagation();
      });
      t.addEventListener('x', () => L.push('L2'));
      t.dispatchEvent(ev());
    },
  ],
  [
    'stopPropagation does not hide later listeners on the same target',
    (L) => {
      const t = new EventTarget();
      t.addEventListener('x', (e) => {
        L.push('L1');
        e.stopPropagation();
      });
      t.addEventListener('x', () => L.push('L2'));
      t.dispatchEvent(ev());
    },
  ],
  [
    'capture listener added after a plain one, at target',
    (L) => {
      const t = new EventTarget();
      t.addEventListener('x', () => L.push('plain'));
      t.addEventListener('x', () => L.push('capture'), true);
      t.dispatchEvent(ev());
    },
  ],
  [
    'event fields inside an abort listener',
    (L) => {
      const ac = new AbortController();
      ac.signal.addEventListener('abort', (e) =>
        L.push(
          `type=${e.type} trusted=${e.isTrusted} phase=${e.eventPhase} target=${e.target === ac.signal} cancelable=${e.cancelable}`,
        ),
      );
      ac.abort();
    },
  ],
  [
    'weak resisting listener, owner dropped, after gc',
    async (L, al) => {
      const t = new EventTarget();
      if (al.sym) {
        (() => {
          const owner = {};
          t.addEventListener('x', () => L.push('R'), {
            [al.sym.weak]: owner,
            [al.sym.resist]: true,
          });
        })();
      } else t.addEventListener('x', () => L.push('R'));
      L.push(`listeners=${await al.count(t, 'x')}`);
      await al.gc();
      await settle(50);
      L.push(`after gc listeners=${await al.count(t, 'x')}`);
      t.dispatchEvent(ev());
    },
  ],
  [
    'weak listener, owner kept, after gc',
    async (L, al) => {
      const t = new EventTarget();
      const owner = {};
      t.addEventListener('x', () => L.push('R'), al.sym ? { [al.sym.weak]: owner } : {});
      await al.gc();
      await settle(50);
      L.push(`after gc listeners=${await al.count(t, 'x')}`);
      t.dispatchEvent(ev());
      L.push(`owner=${typeof owner}`);
    },
  ],
];
module.exports = async (al) => {
  for (const [name, fn] of rows) {
    const L = [];
    try {
      await fn(L, al);
    } catch (e) {
      L.push(`threw ${e.code || e.name}: ${e.message}`);
    }
    await settle();
    al.out(`${name} => ${L.join(',')}`);
  }
};
