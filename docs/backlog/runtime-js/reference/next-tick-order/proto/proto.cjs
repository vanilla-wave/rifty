// Throwaway emulation of candidate B (browser hosts) in guest code, no product change: Node's
// processTicksAndRejections over the turns rifty owns. A callback of a rifty turn (main module, timer,
// immediate, fs callback) is a callback scope: when it returns, its ticks drain synchronously, before
// its microtasks (Node's InternalCallbackScope::Close). A tick queued outside a scope (a promise job,
// queueMicrotask, after await) waits for the microtask checkpoint: one `scheduler.postTask`
// user-blocking task drains it (Chromium runs it before already-queued normal tasks; measured 108/148).
// A turn rifty owns first drains ticks still waiting (the gate). Errors/exit/rejections not modelled.
// usage: node proto/run.cjs <program.cjs>   (rifty's internal nextTick users, e.g. streams, not covered)
const fs = require('node:fs');
const q = [];
let head = 0;
let scope = 0;
let posted = false;
const post = (f) => globalThis.scheduler.postTask(f, { priority: 'user-blocking' });
function drain() {
  scope++;
  try {
    while (head < q.length) {
      const { fn, args } = q[head++];
      fn(...args);
    }
  } finally {
    if (head === q.length) q.length = head = 0;
    scope--;
  }
}
function nextTick(fn, ...args) {
  q.push({ fn, args });
  if (scope === 0 && !posted) {
    posted = true;
    post(() => {
      posted = false;
      drain();
    });
  }
}
const inScope = (fn) =>
  function (...a) {
    if (head < q.length) drain(); // the gate
    scope++;
    try {
      return fn.apply(this, a);
    } finally {
      scope--;
      if (scope === 0) drain();
    }
  };
const st = globalThis.setTimeout;
const si = globalThis.setImmediate;
globalThis.setTimeout = (f, ms, ...a) => st(inScope(f), ms, ...a);
globalThis.setImmediate = (f, ...a) => si(inScope(f), ...a);
for (const name of ['stat', 'readFile']) {
  const orig = fs[name];
  fs[name] = (...a) => {
    const cb = a.pop();
    return orig(...a, inScope(cb));
  };
}
process.nextTick = nextTick;
module.exports = { inScope };
