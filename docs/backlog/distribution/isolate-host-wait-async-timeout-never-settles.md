---
area: distribution
status: draft
title: Isolate host — `Atomics.waitAsync` with a timeout never settles its promise while the run stays alive
created: 2026-12-06
why: A continuation of a timed-out `waitAsync` never runs (its throw neither printed nor in the status), or a later `notify` wakes it with `'ok'`; Node runs it with `'timed-out'`
sources: [docs/public/compat/isolate-host.md]
code: [packages/isolate-guest/src/guest/platform-tasks.ts]
---

## Context

Found by the GPT Sol reviewer, cross-review of PR #539 (2026-12-06); re-run here, linux-x64 WSL, Node v24.16.0, isolated-vm 7.0.2, `packages/isolate-host/dist` built
from `7e6099e8e` (no product change since `16fc86859`), each case through `runCode` and a sandbox `exec`:

| program (`a = new Int32Array(new SharedArrayBuffer(4))`) | Node | `runCode` / `exec` |
|---|---|---|
| `Atomics.waitAsync(a, 0, 0, 20).value.then(x => console.log('wa', x)); setTimeout(() => console.log('timer'), 300);` | `wa timed-out\ntimer\n`, 0 | `timer\n`, 0 |
| the same, a 10 ms interval ticking 30 times instead of the timer | `wa timed-out\ndone\n`, 0 | `done\n`, 0 |
| promise and buffer in globals, `.then(x => { console.log(x); throw Error('boom') })`, 300 ms timer | `timed-out\n`, `Error: boom`, 1 | `timer 0\n`, `''`, 0 (3/3 each) |
| `Atomics.waitAsync(a, 0, 0, 0).value` (settled in the call) | `timed-out` | equal |
| `Atomics.notify(a, 0)` from a timer | `ok` | equal (Claude reviewer, same review) |
| 20 ms timeout, `console.log('notify', Atomics.notify(a, 0))` at 300 ms | `wa timed-out\nnotify 0\n` | `notify 1\nwa ok\n` |

Held in globals, so not `isolate-host-unhandled-rejection-lost-to-gc`. Not the guest: bare isolated-vm 7.0.2, no rifty
(`ctx.evalSync` of `globalThis.p = Atomics.waitAsync(a, 0, 0, 20).value.then(…)`, then `ctx.eval('1')` every 10 ms for 300 ms):
never settles; `Atomics.notify` at 50 ms settles it `ok` (Claude reviewer, re-run here). A busy isolate does not run it,
so `holder.cc:73` `PostDelayedTaskImpl` («Don't wake the isolate») is not it. Suspected, not verified (no V8 source
here): isolated-vm's platform (`src/isolate/platform_delegate.h`) answers `NonNestableDelayedTasksEnabled()` false and
does not implement `PostNonNestableDelayedTask`, whose V8 default drops the task, if V8 posts the timeout that way.

Without a timeout, a `waitAsync` keeps no Node loop alive, and here neither: no hold question. Compat ❌ row
«`Atomics.waitAsync` with a timeout». Owner: distribution (isolate host). Trigger: an agent program using
`waitAsync` with a timeout (worker-free code: a lock with a deadline), or an isolated-vm release touching its platform.

## Question

Where V8 posts the timeout task, and so whether the carrier is upstream (as #589) or rifty's. Fidelity fork for the user,
if upstream is slow: today the gap is silent at run time (❌ in the docs only). A loud throw for `timeout > 0` would
break what is Node's now (a notify before the timeout: `ok`, as Node); a timeout on a rifty timer would leave V8's
waiter registered, so a later `notify` would count it (Node does not).
