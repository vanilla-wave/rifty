'use strict';
// Every function reachable from require('events'): name/length (Node's on any bundle, keepNames).
// String(fn) is not printed: a bundler's print differs (declared, ADR-0580).
const events = require('node:events');
const rows = [];
const describe = (label, obj) => {
  for (const key of Reflect.ownKeys(obj)) {
    const d = Object.getOwnPropertyDescriptor(obj, key);
    for (const [kind, f] of [
      ['value', d.value],
      ['get', d.get],
      ['set', d.set],
    ]) {
      if (typeof f === 'function' && f !== Function.prototype)
        rows.push(`${label}.${String(key)}.${kind} ${JSON.stringify(f.name)}/${f.length}`);
    }
  }
};
describe('events', events);
describe('EventEmitter.prototype', events.prototype);
const e = new events();
e.once('x', function f() {});
rows.push(`once wrapper ${JSON.stringify(e.rawListeners('x')[0].name)}`);
const it = events.on(e, 'y');
describe('on iterator', Object.getPrototypeOf(it));
it.return();
const R = events.EventEmitterAsyncResource;
rows.push(`EventEmitterAsyncResource ${JSON.stringify(R.name)}/${R.length}`);
describe('EventEmitterAsyncResource.prototype', R.prototype);
const d = events.addAbortListener(new AbortController().signal, () => {});
describe('addAbortListener disposable', d);
for (const r of rows) console.log(r);
