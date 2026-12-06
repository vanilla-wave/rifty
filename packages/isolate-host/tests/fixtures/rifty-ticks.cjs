// rifty's `process.nextTick` (`packages/runtime-js/src/builtins/process.ts`: one array a microtask
// drains, and each promise callback first) in live Node: what a program gives there because of the
// tick order alone (runtime-js/next-tick-order-as-node).
// Its domain: a program none of whose ticks throws or exits. What rifty's process then does (dispatch, its
// fatal, its exit) is not the tick order and is not modelled here: such a program ends with 99 and says so.
const { writeSync } = require('node:fs');
// Captured before the program, as the guest's are.
const proc = process;
const { apply } = Reflect;
const later = queueMicrotask;
const { reallyExit } = proc;
const nodeNextTick = proc.nextTick;
const refuse = (what) => {
  writeSync(2, `rifty-ticks: ${what}, not modelled\n`);
  apply(reallyExit, proc, [99]);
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
    } catch {
      refuse('a tick threw');
    } finally {
      draining = false;
    }
  }
  queue.length = 0;
  head = 0;
}
proc.reallyExit = function (code) {
  if (draining) refuse('a tick exited');
  return apply(reallyExit, this, [code]);
};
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
  return apply(then, this, [first(ok), first(err)]);
};
