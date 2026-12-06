// rifty's `process.nextTick` (`packages/runtime-js/src/builtins/process.ts`: one array a microtask
// drains, and each promise callback first) in live Node: what a program gives there because of the
// tick order alone (runtime-js/next-tick-order-as-node).
const { writeSync } = require('node:fs');
const queue = [];
let head = 0;
function drain() {
  while (head < queue.length) {
    const tick = queue[head++];
    try {
      Reflect.apply(tick.fn, undefined, tick.args);
    } catch (error) {
      // As `drainNextTicks` → `dispatchUncaughtException`: the monitor, then the listeners as they are then.
      let heard;
      try {
        process.emit('uncaughtExceptionMonitor', error, 'uncaughtException');
        heard = process.emit('uncaughtException', error, 'uncaughtException');
      } catch (thrown) {
        // A listener threw: exit 7, no 'exit'.
        writeSync(2, `${thrown?.stack ?? thrown}\n`);
        process.reallyExit(7);
      }
      if (heard) continue;
      // Heard by none: no later tick runs; from a microtask of its own (`rethrowUndispatched`), Node's own fatal
      // without a second dispatch — the monitors it already heard are back by 'exit'.
      queue.length = 0;
      head = 0;
      queueMicrotask(() => {
        const monitors = process.rawListeners('uncaughtExceptionMonitor');
        process.removeAllListeners('uncaughtExceptionMonitor');
        process.prependOnceListener('exit', () => {
          for (const m of monitors) process.on('uncaughtExceptionMonitor', m);
        });
        throw error;
      });
      return;
    }
  }
  queue.length = 0;
  head = 0;
}
process.nextTick = function nextTick(fn, ...args) {
  queue.push({ fn, args });
  if (queue.length === 1) queueMicrotask(drain);
};
const { then } = Promise.prototype;
const first = (fn) =>
  typeof fn === 'function'
    ? (value) => {
        drain();
        return fn(value);
      }
    : fn;
Promise.prototype.then = function (ok, err) {
  return then.call(this, first(ok), first(err));
};
