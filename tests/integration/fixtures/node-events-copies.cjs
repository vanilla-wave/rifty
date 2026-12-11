'use strict';
// Shared runtime identity & state across one realm (PR #482 + worker-bundle-one-runtime-per-realm):
// process, fs.watch watcher and stream against require('events'); defaultMaxListeners set through
// one, read through the others; bindings of both the program's EE and process itself (process,
// async_hooks, buffer, inspect); Buffer, timers, chdir/fs/path, and umask/fs singletons.
const EE = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const timers = require('node:timers');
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
r.processMessage =
  attempt(
    () => void process.on('x', Object.assign(new (class Foo {})(), { constructor: undefined })),
  ) ?? 'no throw';
buffer.INSPECT_MAX_BYTES = 1;
r.inspectMax = attempt(() => new EE().emit('error', Buffer.from('abc')));
r.processInspectMax = attempt(() => process.emit('error', Buffer.from('abc')));
buffer.INSPECT_MAX_BYTES = 50;
r.bufferSame =
  globalThis.Buffer === buffer.Buffer && globalThis.Buffer.isBuffer(buffer.Buffer.from('a'));
const { emitWarning, nextTick } = process;
process.emitWarning = function (x) {
  r.emitWarning = `${this === process} ${x.name}`;
};
const e = new EE().setMaxListeners(1);
e.on('x', () => {});
e.on('x', () => {});
process.emitWarning = function (x) {
  r.processEmitWarning = `${this === process} ${x.name}`;
};
const prevProcMax = process.getMaxListeners();
process.setMaxListeners(1);
const noop = () => {};
process.on('__dedup_warn', noop);
process.on('__dedup_warn', noop);
process.removeAllListeners('__dedup_warn');
process.setMaxListeners(prevProcMax);
process.emitWarning = emitWarning;
r.timersSame =
  globalThis.setTimeout === timers.setTimeout && globalThis.setImmediate === timers.setImmediate;
let crossImmediateFired = false;
const crossImmediate = globalThis.setImmediate(() => {
  crossImmediateFired = true;
});
timers.clearImmediate(crossImmediate);
const origCwd = process.cwd();
const sub = `__dedup_sub_${process.pid}`;
fs.mkdirSync(sub);
fs.writeFileSync(`${sub}/k.txt`, 'ok');
r.chdirSync = attempt(() => {
  process.chdir(sub);
  return path.resolve('.') === process.cwd() && fs.readFileSync('k.txt', 'utf8') === 'ok';
});
try {
  process.chdir(origCwd);
} catch {}
fs.rmSync(sub, { recursive: true, force: true });
const prevMask = process.umask(0o077);
const umaskFile = `__dedup_umask_${process.pid}`;
fs.writeFileSync(umaskFile, 'u');
r.umaskFs = fs.statSync(umaskFile).mode & 0o777;
fs.unlinkSync(umaskFile);
process.umask(prevMask);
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
  r.clearImmediateCross = !crossImmediateFired;
  console.log(`COPIES ${JSON.stringify(r)}`);
}, 50);
