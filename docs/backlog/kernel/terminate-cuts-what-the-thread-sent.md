---
area: kernel
status: draft
title: "`Worker#terminate()` delivers what the thread sent before it, as Node"
created: 2026-12-10
why: Node drains a Worker's ports at its exit, so a message, a fatal error or the thread's own exit code already sent before `terminate()` reach the owner; rifty's SIGKILL cuts them (a lost `'message'`, a lost `'error'`, `'exit'` 1 for a thread that exited 5)
sources: [PR #759 review 2026-12-10, PR #657, tests/browser-unit/fixtures/worker-terminate-cut-programs.ts]
code: [packages/kernel/src/process-manager.ts, packages/runtime-js/src/builtins/worker_threads.ts]
---

## Context

node-file rows `worker-threads-terminate-cuts-{message,error,exit-code}` (COI;
`nodeStdout` records Node's line, the pin rifty's outcome — a drain reds the
pin). Compat process.md «What a thread sent before `Worker#terminate()`» ⚠️.

| row | Node 24.16.0 | rifty (COI kernel child) |
|---|---|---|
| `message`: thread posts `a`, `b`; owner terminates on `a` | `message a / after call / message b / exit 1 / settled 1` | `message b` absent |
| `error`: thread throws, owner blocks 300 ms, then terminates | `message up / after call / error boom / exit 1 / settled 1` | no `'error'` |
| `exit-code`: thread `process.exit(5)`, owner blocks 300 ms, then terminates | `exit 5 / settled 5` | `exit 1 / settled 1` |

Counts: each cell one outcome — Node 20/20 unloaded and 40/40 beside 20 busy
loops (20 cores); rifty PR #759 head 20/20 unloaded and 40/40 under the same
load, main 10/10 (`message`, `error`).

Node: `node --expose-internals -p "require('internal/worker').Worker.toString()"`
(v24.16.0) — `[kOnExit]` runs `drainMessagePort(this[kPublicPort])` and
`drainMessagePort(this[kPort])`; `terminate()` is `this[kHandle].stopThread()`.

rifty (by reading, `process-manager.ts`): `kill` → `killRecordTree` →
`_terminate` accepts the `signal` outcome, `endWorker()` + `_abandonTerminal()`;
`_scheduleTerminalFinish` (host timeout 0) → `_finishTerminal` → `_closeControl()`.
- message / error: `ipc:message` / `ipc:error` frames still queued on the
  control port when it closes are dropped.
- exit code: even a `control:self-exit` read after the kill is refused —
  `_settleAfterStdio` → `_acceptOutcome` keeps the `signal` outcome accepted
  first (ADR-0347 single outcome).

PR #657 (#649) ordered the Worker's exit message vs its control port (the
control seal, natural end only). Here every lost frame and the self-exit share
the one control port: what's missing is reading its queue before close, without
letting thread code run after the stop. Same chokepoint (`_terminate`'s TODO),
one design: `kernel/sigkill-abandons-committed-stdio` (stdout; Node drains it at
`kOnExit` too). Related: `kernel/sigkill-escalation-after-accepted-outcome`.
node-file row `worker-error-terminate-race` (COI pin `message before / exit 1 /
terminate resolved 1`, no `'error'`) is this cut's racing form; its pin moves
with the fix.

## Question

Can the kernel deliver, on a SIGKILL'd worker, every frame the thread posted
before the kill (`ipc:message`, `ipc:error`, `control:self-exit` on the control
port) while no thread code runs after `terminate()`, as Node's `stopThread` +
`drainMessagePort`? Does the exit-code cell need ADR-0347's single-outcome rule
changed for a self-exit already sent before the kill?
