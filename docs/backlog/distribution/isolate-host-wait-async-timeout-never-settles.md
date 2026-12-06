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
| w1: 20 ms timeout; w2: no timeout, at 100 ms; `Atomics.notify(a, 0, 1)` at 200 ms; both held | `w1 timed-out\nnotify 1\nw2 ok\n` | `notify 1\nw1 ok\n` (w2 never woken) |

Held in globals, so not `isolate-host-unhandled-rejection-lost-to-gc`. Not the guest: bare isolated-vm 7.0.2, no rifty
(`ctx.evalSync` of `globalThis.p = Atomics.waitAsync(a, 0, 0, 20).value.then(…)`, then `ctx.eval('1')` every 10 ms for 300 ms):
never settles; `Atomics.notify` at 50 ms settles it `ok` (Claude reviewer, re-run here). A busy isolate does not run it,
so `holder.cc:73` `PostDelayedTaskImpl` («Don't wake the isolate») is not it. In isolated-vm's platform
(`src/isolate/platform_delegate.h:20-22`, `holder.h:57-63`): non-nestable tasks are enabled and forwarded to `PostTask`
(a notify's settle runs), non-nestable *delayed* tasks are disabled and `PostNonNestableDelayedTaskImpl` is not overridden
(V8's default, `v8-platform.h:195-197` in Node 24's headers, does nothing). That V8 posts the timeout as a non-nestable
delayed task: not verified (no V8 source here). `code:` is the guest wrapper a rifty-side carrier would change, not the cause.

A `waitAsync`, with a timeout or without, keeps no Node loop alive (alone: exit 0, nothing printed), and here neither: no hold question. Compat ❌ row
«`Atomics.waitAsync` with a timeout». Owner: distribution (isolate host). Trigger: an agent program using
`waitAsync` with a timeout (worker-free code: a lock with a deadline), or an isolated-vm release touching its platform.

## Question

Where V8 posts the timeout task, and so whether the carrier is upstream (as #589) or rifty's. Fidelity fork for the user,
if upstream is slow: today the gap is silent at run time (❌ in the docs only). A loud throw for `timeout > 0` would
break what is Node's now (a notify before the timeout). A timeout on an unref'd rifty timer in the guest wrapper (it
already returns its own promise; rifty's unref'd timers fire during the drain, compat «`unref()`'d timer») would
settle `'timed-out'` on time, but V8's waiter stays queued: a later `notify` still counts it and, with a count, still
takes a later waiter's wake — today that program goes on late through the stale `'ok'`, then it would not go on (w2
waits for its own timeout, or forever).
