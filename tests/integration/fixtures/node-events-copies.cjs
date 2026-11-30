'use strict';
// node:events across the io copies of one realm (PR #482): process, an fs.watch watcher and a stream
// against require('events'); defaultMaxListeners set through one, read through the others; the
// bindings of the program's own copy (its process, async_hooks, buffer, inspect).
const EE = require('node:events');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const { AsyncResource } = require('node:async_hooks');
const buffer = require('node:buffer');
const w = fs.watch('.');
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const attempt = (f) => {
  try {
    return f();
  } catch (e) {
    return `throws ${e.message.slice(-40)}`;
  }
};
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
w.close();
r.asyncResource = attempt(
  () => new EE.EventEmitterAsyncResource({ name: 'r' }).asyncResource instanceof AsyncResource,
);
// A stand-in util binding would print `[Object]`.
r.message =
  attempt(
    () => void new EE().on('x', Object.assign(new (class Foo {})(), { constructor: undefined })),
  ) ?? 'no throw';
buffer.INSPECT_MAX_BYTES = 1;
r.inspectMax = attempt(() => new EE().emit('error', Buffer.from('abc')));
buffer.INSPECT_MAX_BYTES = 50;
const { emitWarning, nextTick } = process;
process.emitWarning = function (x) {
  r.emitWarning = `${this === process} ${x.name}`;
};
const e = new EE().setMaxListeners(1);
e.on('x', () => {});
e.on('x', () => {});
process.emitWarning = emitWarning;
process.nextTick = function (...a) {
  if (a[0]?.name === 'emitUnhandledRejectionOrErr') r.nextTick = this === process;
  return Reflect.apply(nextTick, this, a);
};
const c = new EE({ captureRejections: true });
c.on('error', (err) => {
  r.captured = err.message;
});
c.on('x', async () => {
  throw new Error('r');
});
c.emit('x');
process.once('unhandledRejection', (err) => {
  r.unhandled = err.message;
});
setTimeout(() => {
  process.nextTick = nextTick;
  console.log(`COPIES ${JSON.stringify(r)}`);
}, 50);
