'use strict';
const events = require('node:events');
const { EventEmitter } = events;
const rows = [];
const row = (name, fn) => {
  let v;
  try {
    v = fn();
  } catch (e) {
    v = `throws ${e.name}${e.code ? ` ${e.code}` : ''}: ${e.message}`;
  }
  rows.push(`${name} = ${typeof v === 'string' ? v : JSON.stringify(v)}`);
};
row('exports', () => Object.getOwnPropertyNames(events).sort().join(','));
row('EventEmitter.length', () => EventEmitter.length);
row('toString head', () => String(EventEmitter).slice(0, 30));
row('proto keys', () => Object.keys(EventEmitter.prototype).join(','));
row('instance keys', () => Object.keys(new EventEmitter()).join(','));
row('method names/lengths', () =>
  Object.keys(EventEmitter.prototype)
    .filter((k) => typeof EventEmitter.prototype[k] === 'function')
    .map((k) => `${k}:${EventEmitter.prototype[k].name}/${EventEmitter.prototype[k].length}`)
    .join(' '),
);
row('static names', () =>
  [
    'once',
    'on',
    'getEventListeners',
    'getMaxListeners',
    'setMaxListeners',
    'listenerCount',
    'addAbortListener',
    'init',
  ]
    .map(
      (k) =>
        `${k}:${typeof events[k] === 'function' ? `${events[k].name}/${events[k].length}` : typeof events[k]}`,
    )
    .join(' '),
);
row('listenerCount(ev, fn)', () => {
  const e = new EventEmitter();
  const f = () => {};
  e.on('x', f);
  e.on('x', () => {});
  return e.listenerCount('x', f);
});
row('errorMonitor', () => {
  const e = new EventEmitter();
  let m = 0;
  e.on(EventEmitter.errorMonitor, () => m++);
  try {
    e.emit('error', new Error('b'));
  } catch {}
  return m;
});
row('unhandled non-Error', () => new EventEmitter().emit('error', 'str'));
row('unhandled undefined', () => new EventEmitter().emit('error'));
row('setMaxListeners(-1)', () => new EventEmitter().setMaxListeners(-1));
row('on(non-fn)', () => new EventEmitter().on('x', 1));
row('removeAllListeners emits removeListener', () => {
  const e = new EventEmitter();
  const out = [];
  e.on('removeListener', (n) => out.push(n));
  e.on('x', () => {});
  e.on('y', () => {});
  e.removeAllListeners();
  return out;
});
row('removeAllListeners(undefined)', () => {
  const e = new EventEmitter();
  e.on('x', () => {});
  e.removeAllListeners(undefined);
  return e.listenerCount('x');
});
row('eventNames', () => {
  const e = new EventEmitter();
  e.on('a', () => {});
  e.on(Symbol.for('s'), () => {});
  return e.eventNames().map(String);
});
row('_eventsCount', () => {
  const e = new EventEmitter();
  e.on('a', () => {});
  return e._eventsCount;
});
row('for-in mixin', () => {
  const o = {};
  for (const k in EventEmitter.prototype) o[k] = EventEmitter.prototype[k];
  return typeof o.on;
});
row('captureRejections', () => typeof EventEmitter.captureRejections);
row('defaultMaxListeners = -1', () => {
  EventEmitter.defaultMaxListeners = -1;
});
row('events.once(1)', () => {
  events.once(1, 'x').catch((e) => console.log('once(1) rejects', e.code, e.message));
  return 'pending';
});
row(
  'getEventListeners(ee)',
  () =>
    events.getEventListeners(
      new EventEmitter().on('x', () => {}),
      'x',
    ).length,
);
row('getEventListeners(signal)', () => {
  const ac = new AbortController();
  ac.signal.addEventListener('abort', () => {});
  return events.getEventListeners(ac.signal, 'abort').length;
});
row('setMaxListeners(1, signal)', () => {
  const ac = new AbortController();
  events.setMaxListeners(1, ac.signal);
  return events.getMaxListeners(ac.signal);
});
row('listenerCount(signal)', () => {
  const ac = new AbortController();
  ac.signal.addEventListener('abort', () => {});
  return events.listenerCount(ac.signal, 'abort');
});
row('EventEmitterAsyncResource', () => typeof events.EventEmitterAsyncResource);
row('once wrapper name', () => {
  const e = new EventEmitter();
  e.once('x', function f() {});
  return e.rawListeners('x')[0].name;
});
row('inspect', () => require('node:util').inspect(new EventEmitter()).replace(/\n\s*/g, ' '));
row('emit in-flight add', () => {
  const e = new EventEmitter();
  const out = [];
  e.on('x', () => {
    out.push(1);
    e.on('x', () => out.push(3));
  });
  e.on('x', () => out.push(2));
  e.emit('x');
  return out;
});
for (const r of rows) console.log(r);
const ee = new EventEmitter();
for (let i = 0; i < 11; i++) ee.on('leak', () => {});
process.on('warning', (w) => console.log('warning event', w.name, w.message));
(async () => {
  const e = new EventEmitter();
  setTimeout(() => {
    e.emit('d', 1);
    e.emit('d', 2);
    e.emit('end');
  }, 1);
  const got = [];
  try {
    for await (const [v] of events.on(e, 'd', { close: ['end'] })) got.push(v);
    console.log('events.on', got);
  } catch (err) {
    console.log('events.on throws', err.message);
  }
  const c = new EventEmitter({ captureRejections: true });
  c.on('error', (err) => console.log('captured', err.message));
  c.on('x', async () => {
    throw new Error('rej');
  });
  c.emit('x');
})();
