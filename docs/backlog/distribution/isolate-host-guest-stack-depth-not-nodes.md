---
area: distribution
status: draft
title: The isolate guest's JS stack is ~8× deeper than Node's — its RangeError comes later
created: 2026-12-07
why: a guest program's maximum call depth differs from live Node's (104 422 vs 12 546 frames), so a recursion that overflows in Node completes in rifty, and work at the stack edge costs 8× (a url-legacy row 51–61 s on EPYC 7763)
sources: [isolated-vm 7.0.2 src/isolate/environment.cc:58-67, isolated-vm 7.0.2 src/isolate/environment.cc:267-275, isolated-vm 7.0.2 src/lib/thread_pool.cc:76-79, PR t3/isolate-host-url-legacy-bound, docs/backlog/toolchain-build/tests-within-2x-of-timeout.md]
code: [packages/isolate-host/src/pool.ts, packages/isolate-host/src/child/main.ts, packages/isolate-host/tests/url-legacy.test.ts, packages/isolate-host/tests/limits.test.ts, docs/public/compat/isolate-host.md]
---

## Context

Finding (2026-12-07, main 250681ce9, linux-x64 i5-13600KF, Node v24.16.0):

```js
let d = 0; function f() { d++; f(); } try { f(); } catch {} console.log(d);
```

- `node main.js` → `12546`.
- sandbox `exec('main.js')` (`createSandbox` over `dist`) → `104422` (8.3×).

Cause: isolated-vm 7.0.2 `IsolateEnvironment::AsyncEntry` (`src/isolate/environment.cc:267–275`)
sets a non-default isolate's V8 stack limit to its pool thread's whole stack (the base
`pthread_attr_getstack` gives, `:58–67`, + 24 KiB). The pool thread is a `std::thread` with default
attributes (`src/lib/thread_pool.cc:76–79`); glibc sizes such a thread's stack from `RLIMIT_STACK`
(8 MiB here, `ulimit -s` 8192 — glibc's behavior, not in these sources; the CI runners' limit not
checked). Node's own isolate runs at V8's `--stack-size` (984 KiB).

Observable: `RangeError: Maximum call stack size exceeded` comes ~8× later than in Node — a
program that overflows in Node runs in rifty; a program reading its depth reads another number.
Declared: compat `isolate-host.md` row «JS call stack depth» ⚠️, carrier `limits.test.ts`
(direction only: the guest deeper than live Node). The 8.3× is one machine's (i5-13600KF).

Cost: url-legacy guest-rows `stack-edge-with-owner` (recursion to the edge, a `url.parse` at
each frame, 40 frame sizes) runs 8.2 s in the sandbox vs 2.4 s in Node locally; 51–61 s
(oracle + guest) on EPYC 7763 CI, its bound 125 s for that measurement.

Constraint: no isolated-vm fork, PR or issue (user, last 2026-12-07); a fix or a declared
ceiling stays in rifty. Open: the worker's `RLIMIT_STACK` at spawn (it also sizes the worker's
main thread and libuv's), another rifty-side limit, or a declared ceiling (compat ⚠️) — not
designed here.
