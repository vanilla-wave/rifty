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
      // Heard by none (`beginFatal`): no later tick runs; `_exiting`, `exitCode` 1 and 'exit' 1 at once (a throw
      // there is nobody's), the status as 'exit' left it; the report and the end from a microtask of its own
      // (`rethrowUndispatched`).
      queue.length = 0;
      head = 0;
      if (!process._exiting) {
        process._exiting = true;
        process.exitCode = 1;
        try {
          process.emit('exit', 1);
        } catch {}
      }
      const status = process.exitCode;
      // `afterReport`: the status as 'exit' left it, then as the report's own guest code (a `prepareStackTrace`) leaves it.
      queueMicrotask(() => {
        process.exitCode = status;
        writeSync(2, `${error?.stack ?? error}\n`);
        process.reallyExit(process.exitCode ?? 1);
      });
      return;
    }
  }
  queue.length = 0;
  head = 0;
}
const nodeNextTick = process.nextTick;
process.nextTick = function nextTick(fn, ...args) {
  // Node's own refusal of a callback that is none; nothing is queued once the process is exiting.
  if (typeof fn !== 'function') return nodeNextTick(fn);
  if (process._exiting) return;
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
