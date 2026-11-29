'use strict';
// One node:events per realm (PR #482 review round 2, S5): process, an fs.watch watcher and a stream
// against require('events'), and defaultMaxListeners set through one read through the others.
const EE = require('node:events');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const w = fs.watch('.');
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
let ctor;
for (let p = Object.getPrototypeOf(process); p !== null; p = Object.getPrototypeOf(p)) {
  if (has(p, 'setMaxListeners') && has(p, 'emit')) {
    ctor = p.constructor;
    break;
  }
}
const r = {
  processIsEE: process instanceof EE,
  watcherIsEE: w instanceof EE,
  readableIsEE: new Readable({ read() {} }) instanceof EE,
  processChainCtorIsEE: ctor === EE,
};
EE.defaultMaxListeners = 27;
r.viaProcessCtor = ctor?.defaultMaxListeners;
r.processMax = process.getMaxListeners();
r.watcherMax = w.getMaxListeners();
// The shared set's util binding is the realm's rifty inspect (a stand-in would print `[Object]`).
try {
  new EE().on('x', Object.create(null));
} catch (e) {
  r.message = e.message.slice(-40);
}
w.close();
console.log(`COPIES ${JSON.stringify(r)}`);
