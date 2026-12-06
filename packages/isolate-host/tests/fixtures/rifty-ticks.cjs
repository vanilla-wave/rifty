// rifty's `process.nextTick` (`packages/runtime-js/src/builtins/process.ts`: one array a microtask
// drains, and each promise callback first) in live Node: what a program gives there because of the
// tick order alone (runtime-js/next-tick-order-as-node).
const { writeSync } = require('node:fs');
const { inspect, types } = require('node:util');
// Captured before the program, as the guest's are.
const { apply } = Reflect;
const later = queueMicrotask;
const queue = [];
let head = 0;
// `alreadyDead`: after the first fatal a tick's throw is nobody's.
let dead = false;
// The report's text, not the guest's `fatalReportText` (how often it reads an own `stack` getter differs: Node's
// own count is `runtime-js/node-eval-non-string-stack`'s); it never throws.
const report = (error) => {
  try {
    return types.isNativeError(error) ? String(error.stack) : inspect(error);
  } catch {
    return inspect(error);
  }
};
function drain() {
  while (head < queue.length) {
    const tick = queue[head++];
    try {
      apply(tick.fn, undefined, tick.args);
    } catch (error) {
      if (dead) continue;
      // As `drainNextTicks` → `dispatchUncaughtException`: the monitor, then the listeners as they are then.
      let heard;
      try {
        process.emit('uncaughtExceptionMonitor', error, 'uncaughtException');
        heard = process.emit('uncaughtException', error, 'uncaughtException');
      } catch (thrown) {
        // A listener threw: exit 7, no 'exit'.
        writeSync(2, `${report(thrown)}\n`);
        process.reallyExit(7);
      }
      if (heard) continue;
      // Heard by none (`beginFatal`): no later tick runs; `_exiting`, `exitCode` 1 and 'exit' 1 at once (a throw
      // there is nobody's), the status as 'exit' left it; the report and the end from a microtask of its own
      // (`rethrowUndispatched`).
      dead = true;
      if (!process._exiting) {
        process._exiting = true;
        process.exitCode = 1;
        try {
          process.emit('exit', 1);
        } catch {}
      }
      // After 'exit': a tick its listeners queued is gone with the rest.
      queue.length = 0;
      head = 0;
      const status = process.exitCode;
      // `afterReport`: the status as 'exit' left it, then as the report's own guest code (a `prepareStackTrace`) leaves it.
      later(() => {
        process.exitCode = status;
        writeSync(2, `${report(error)}\n`);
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
  if (queue.length === 1) later(drain);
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
