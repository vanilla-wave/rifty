// rifty's `process.nextTick` (`packages/runtime-js/src/builtins/process.ts`: one array a microtask
// drains, and each promise callback first) in live Node: what a program gives there because of the
// tick order alone (runtime-js/next-tick-order-as-node).
const queue = [];
let head = 0;
function drain() {
  while (head < queue.length) {
    const tick = queue[head++];
    try {
      Reflect.apply(tick.fn, undefined, tick.args);
    } catch (error) {
      // Heard: the monitor, the listener, and the queue goes on. Not: no later tick runs, and the error is
      // thrown from a microtask of its own (`rethrowUndispatched`), not from what drained the queue.
      if (process.listenerCount('uncaughtException') > 0) {
        process.emit('uncaughtExceptionMonitor', error, 'uncaughtException');
        process.emit('uncaughtException', error, 'uncaughtException');
      } else {
        queue.length = 0;
        head = 0;
        queueMicrotask(() => {
          throw error;
        });
        return;
      }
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
