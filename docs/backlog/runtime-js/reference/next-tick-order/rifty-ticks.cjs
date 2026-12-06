// rifty's `process.nextTick` (`packages/runtime-js/src/builtins/process.ts`: one array a microtask
// drains, and each promise callback first) in live Node: what a program gives there because of the
// tick order alone (runtime-js/next-tick-order-as-node).
// Its domain: a program whose ticks neither exit nor throw but to an `uncaughtException` listener that hears it
// (`drainNextTicks` → `dispatchUncaughtException`: the monitor, the listeners, the queue goes on). What rifty's
// process does past that (its fatal, its exit) is not the tick order and is not modelled here: such a program ends
// with 99 and says so.
const { writeSync } = require('node:fs');
// Captured before the program, as the guest's are.
const proc = process;
const { apply } = Reflect;
const later = queueMicrotask;
const { reallyExit } = proc;
const nodeNextTick = proc.nextTick;
const refuse = (what) => {
  try {
    writeSync(2, `rifty-ticks: ${what}, not modelled\n`);
  } finally {
    apply(reallyExit, proc, [99]);
  }
};
const queue = [];
let head = 0;
let draining = false;
function drain() {
  while (head < queue.length) {
    const tick = queue[head++];
    draining = true;
    try {
      apply(tick.fn, undefined, tick.args);
    } catch (error) {
      // Its listeners too: an exit of theirs is out of the domain.
      let heard = false;
      try {
        proc.emit('uncaughtExceptionMonitor', error, 'uncaughtException');
        heard = proc.emit('uncaughtException', error, 'uncaughtException');
      } catch {
        refuse('a listener of a tick’s throw threw');
      }
      if (!heard) refuse('a tick threw, heard by none');
    } finally {
      draining = false;
    }
  }
  queue.length = 0;
  head = 0;
}
// Every way out of a tick, at its start.
for (const name of ['exit', 'reallyExit', 'abort', 'kill']) {
  const own = proc[name];
  if (typeof own !== 'function') continue;
  proc[name] = {
    [name](...args) {
      if (draining && (name !== 'kill' || args[0] === proc.pid)) refuse('a tick exited');
      return apply(own, this, args);
    },
  }[name];
}
proc.nextTick = function nextTick(fn, ...args) {
  // Node's own refusal of a callback that is none; nothing is queued once the process is exiting.
  if (typeof fn !== 'function') return apply(nodeNextTick, proc, [fn]);
  if (proc._exiting) return;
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
  return then.call(this, first(ok), first(err)); // as the guest's
};
