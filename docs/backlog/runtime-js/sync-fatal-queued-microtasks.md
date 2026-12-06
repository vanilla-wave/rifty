---
area: runtime-js
status: draft
title: "Microtasks a CommonJS entry or `-e` queued before its synchronous fatal throw never run, as in Node"
created: 2026-11-18
why: Node exits inside TriggerUncaughtException before the microtask queue drains; rifty reaches the fatal terminal after promise hops, so such a microtask prints and its `exit()` sets the status on every host
sources: [docs/public/compat/process.md, docs/adr/runtime-js/0445-dispatch-node-process-lifecycle-events-before-terminal-handling.md]
code: [packages/runtime-js/src/builtins/node-entry.ts, packages/runtime-js/src/module-loader/loader.ts, packages/workbench/src/workers/no-coi-project-command.ts]
---

## Context

PR #406 outside finding 9 (r2/r3 cross-review probes). Node v24.16.0, probe
2026-11-18, entry `Promise.resolve().then(() => { …; console.log('micro') })`
then `throw new Error('boom')`:

- `.cjs` and `-e`: no `micro`; status 1 whatever the microtask does
  (`exitCode = 5` → 1, `process.exit(0)` → never runs).
- `.mjs`: `micro` prints and `process.exit(9)` there → 9 (ES module evaluation
  rejects; the microtask runs first in Node too).

Rifty (code read, `node-entry.ts` `runNodeEntry`): the program branch dispatches
after `await loader.import(...)`, so the microtask has run before the dispatch;
the eval branch dispatches synchronously, but the no-COI host's
`await runNodeEntry` catch runs after a hop. PR #406 restores
`exitCode` to the fatal `'exit'` listeners' value (a microtask's write no
longer changes the status, carrier `eval-fatal-microtask-exit-code`); its
output and an `exit()` still take effect (`.cjs` + `exit(4)` → 4, r3 reviewer
probe, scratch). Dedup (main + open PRs, 2026-11-18): `late-unhandled-rejection-drain`
owns a rejection vs an already-queued callback, not this. Fault: `observable-order`.
Compat ⚠️ `process.md` "Handler dispatch … no-COI".

Same class from a tick (2026-11-29, `runtime-js/next-tick-order-as-node` probes): no listener,
`Promise.resolve().then(() => console.log('then-ran')); process.nextTick(() => { throw new Error('boom') })`
— Node prints nothing on stdout, exit 1 (20/20); isolate `runCode` / `exec` `then-ran`, exit 1 (5/5).

Same class from a handled throw (2026-12-06, PR #585 outside review, Node v24.16.0): Node runs no microtask
and no later tick after a tick that threw and was heard until the next callback scope closes (the queued
`setImmediate(noop)`, R4 of `runtime-js/next-tick-order-as-node`). An `uncaughtException` listener, two ticks
that throw, a third tick, a `then`, a `setImmediate`: Node `ue:a,ue:b,imm,t3,p` (30/30); isolate `runCode` /
`exec` (main and ADR-0587 alike) `ue:a,ue:b,t3,p,imm` — the isolate's call ends with V8's checkpoint, which JS
cannot skip. Pinned: `isolate-host/tests/next-tick-order.test.ts` «R4, two ticks throw, an immediate queued».

## Question

Can the CommonJS loader or eval runner reach the dispatch and the terminal
before any guest microtask runs (a synchronous evaluation path), and what does
that path cost the loader?
