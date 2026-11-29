// What a guest can observe of the realm's EventTarget (C's patch, D's classes) and what a guest's own
// wrapping does to the core's resisting listener; in a page, whether the page's DOM listeners behave
// as before. Compared with Node where Node has the row, with `today` otherwise.
const sp = require('node:stream/promises');
const { Readable, Writable } = require('node:stream');
const settle = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const fnFacts = (f) => {
  const src = Function.prototype.toString.call(f);
  return `name=${f.name} length=${f.length} native=${/\[native code\]/.test(src)} ctor=${(() => {
    try {
      Reflect.construct(String, [], f);
      return true;
    } catch {
      return false;
    }
  })()}`;
};
const desc = (o, k) => {
  const d = Object.getOwnPropertyDescriptor(o, k);
  return d ? `w=${d.writable} e=${d.enumerable} c=${d.configurable}` : 'none';
};
const pipelineAfterStop = async (L) => {
  const ac = new AbortController();
  ac.signal.addEventListener('abort', (e) => e.stopImmediatePropagation());
  const r = new Readable({ read() {} });
  const w = new Writable({
    write(_c, _e, cb) {
      cb();
    },
  });
  const p = sp.pipeline(r, w, { signal: ac.signal }).then(
    () => 'resolved',
    (e) => e.code || e.name,
  );
  setTimeout(() => ac.abort(), 5);
  L.push(await Promise.race([p, settle(500).then(() => 'pending')]), `destroyed=${r.destroyed}`);
};
const rows = [
  [
    'EventTarget.prototype.addEventListener',
    (L) => L.push(fnFacts(EventTarget.prototype.addEventListener)),
  ],
  [
    'EventTarget.prototype.removeEventListener',
    (L) => L.push(fnFacts(EventTarget.prototype.removeEventListener)),
  ],
  [
    'Event.prototype.stopImmediatePropagation',
    (L) => L.push(fnFacts(Event.prototype.stopImmediatePropagation)),
  ],
  ['addEventListener descriptor', (L) => L.push(desc(EventTarget.prototype, 'addEventListener'))],
  [
    'EventTarget/AbortSignal/Event',
    (L) => L.push(fnFacts(EventTarget), fnFacts(AbortSignal), fnFacts(Event)),
  ],
  [
    'getter reads of an options object',
    (L) => {
      const reads = [];
      const opts = {};
      for (const k of ['capture', 'once', 'passive', 'signal'])
        Object.defineProperty(opts, k, {
          get() {
            reads.push(k);
            return undefined;
          },
        });
      new EventTarget().addEventListener('x', () => {}, opts);
      L.push(reads.join('+'));
    },
  ],
  [
    'frames between a listener and dispatchEvent',
    (L) => {
      const t = new EventTarget();
      let stack = '';
      t.addEventListener('x', function probeListener() {
        stack = new Error('s').stack;
      });
      (function probeCaller() {
        t.dispatchEvent(new Event('x'));
      })();
      const lines = stack.split('\n').slice(1);
      const i = lines.findIndex((l) => l.includes('probeCaller'));
      L.push(`between=${i - 1}`);
    },
  ],
  [
    'a guest wrapper of addEventListener that forwards all arguments, pipeline after a stopper',
    async (L) => {
      const proto = EventTarget.prototype;
      const orig = proto.addEventListener;
      let seen = 0;
      proto.addEventListener = function (...args) {
        seen++;
        return Reflect.apply(orig, this, args);
      };
      try {
        await pipelineAfterStop(L);
      } finally {
        proto.addEventListener = orig;
      }
      L.push(`wrapper saw ${seen > 0}`);
    },
  ],
  [
    'a guest replacement of addEventListener that forwards (type, listener, capture), pipeline after a stopper',
    async (L) => {
      const proto = EventTarget.prototype;
      const orig = proto.addEventListener;
      proto.addEventListener = function (type, fn, o) {
        return Reflect.apply(orig, this, [
          type,
          fn,
          typeof o === 'object' && o !== null ? !!o.capture : !!o,
        ]);
      };
      try {
        await pipelineAfterStop(L);
      } finally {
        proto.addEventListener = orig;
      }
    },
  ],
  [
    'page DOM: capture/bubble/stop/once/handleEvent/remove on elements',
    async (L, al) => {
      if (al.realm !== 'page' || typeof document === 'undefined') return L.push('n/a');
      const parent = document.createElement('div');
      const child = document.createElement('button');
      parent.appendChild(child);
      document.body.appendChild(parent);
      const off = new AbortController();
      const h = { handleEvent: (e) => L.push(`obj ${e.eventPhase}`) };
      const rm = () => L.push('removed-ran');
      parent.addEventListener('click', () => L.push('parent capture'), true);
      parent.addEventListener('click', () => L.push('parent bubble'));
      child.addEventListener('click', h);
      child.addEventListener('click', () => L.push('child once'), { once: true });
      child.addEventListener('click', rm);
      child.removeEventListener('click', rm);
      try {
        child.addEventListener('click', () => L.push('child signal'), { signal: off.signal });
      } catch (e) {
        L.push(`signal option threw ${e.name}`);
      }
      child.addEventListener('click', function (e) {
        L.push(`child this=${this === child}`);
        e.stopPropagation();
      });
      child.click();
      off.abort?.();
      child.click();
      parent.remove();
    },
  ],
  [
    'page DOM: stopImmediatePropagation on an element',
    async (L, al) => {
      if (al.realm !== 'page' || typeof document === 'undefined') return L.push('n/a');
      const el = document.createElement('div');
      document.body.appendChild(el);
      el.addEventListener('ping', (e) => {
        L.push('L1');
        e.stopImmediatePropagation();
      });
      el.addEventListener('ping', () => L.push('L2'));
      try {
        el.dispatchEvent(new Event('ping'));
      } catch (e) {
        L.push(`dispatch threw ${e.name}`);
      }
      el.remove();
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
