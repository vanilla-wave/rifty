---
area: distribution
status: draft
title: Isolate host — `Atomics.waitAsync` with a timeout never settles its promise while the run stays alive
created: 2026-12-06
why: A continuation of a timed-out `waitAsync` never runs (its throw neither printed nor in the status); Node runs it with `'timed-out'`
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

Held in globals, so not `isolate-host-unhandled-rejection-lost-to-gc`. A busy isolate (the interval) does not run it
either, so isolated-vm's delayed task not waking an idle isolate (`src/isolate/holder.cc:73`
`PostDelayedTaskImpl`, «Don't wake the isolate») is not the whole cause. Where V8 posts the timeout task and why it
never runs: not traced. The guest's wrapper (`platform-tasks.ts`, gating the settle once `'exit'` began) only
chains the native promise; not ruled out.

Without a timeout, a `waitAsync` keeps no Node loop alive, and here neither: no hold question. Compat ❌ row
«`Atomics.waitAsync` with a timeout». Owner: distribution (isolate host). Trigger: an agent program using
`waitAsync` with a timeout (worker-free code: a lock with a deadline), or the next change to `platform-tasks.ts`.

## Question

Is the lost timeout isolated-vm's (a V8 task runner path it does not serve) or the guest wrapper's? The answer
decides the carrier: upstream (as #589) or a guest fix.
