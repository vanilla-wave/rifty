---
area: runtime-js
status: draft
title: "An `'exit'` listener's throw reaches `'uncaughtException'`, and its `exitCode` sets a fatal throw's status, as in Node"
created: 2026-09-24
why: rifty treats a throw inside an `'exit'` listener as a new fatal error (stderr, status 1) where Node routes it to `'uncaughtException'` and keeps the status; after a no-listener throw rifty exits 1 even when an `'exit'` listener set `exitCode` (Node: that code) — kernel children and no-COI asynchronous throws; a no-COI project command's synchronous entry/eval throw honours it since 2026-11-18
sources: [docs/backlog/runtime-js/reference/process-lifecycle-events-exit-code-evidence.md, docs/adr/runtime-js/0445-dispatch-node-process-lifecycle-events-before-terminal-handling.md, docs/public/compat/process.md]
code: [packages/runtime-js/src/builtins/process-lifecycle-events.ts, packages/runtime-js/src/builtins/process.ts, packages/runtime-js/src/builtins/fs-io-submitted.ts]
---

## Context

Sandbox (ADR-0568): a member of the lifecycle class, compat ⚠️ (row "A run's lifecycle and exit status", measured in `reference/isolate-host-sandbox-lifecycle-class.md`). Owner: runtime-js. Trigger: the next change to `'exit'` listener dispatch, or a sandbox consumer whose exit code an `'exit'` listener sets.

REV-12 discoveries of `runtime-js/reference/process-lifecycle-events-exit-code-evidence.md`
(vitest-run-in-browser item 7; unit Out of scope: "A throw from an `'exit'`
listener … not claimed" (Node o39) and "A no-listener throw whose `'exit'`
listener sets `exitCode` … the default Worker report still exits 1").

Probe 2026-09-24 (scratch `child-worker` parity case, forked child through
the kernel Worker route, `tools/node-parity-runner` `runInNode`/
`runInRifty` @ `8c8993649`):

```
child                                              node v24.16.0                          rifty
'exit' listener throws + 'uncaughtException' one   ["exit 0","caught inexit"] code 0      ["exit 0"] code 1, stderr names inexit
'exit' sets exitCode = 5; setTimeout throw (none)  ["exit 1"] code 5, stderr               ["exit 1"] code 1, stderr
```

PR #486 round 7 (isolate host, exit differential `thrown:exitExplicit/*:listeners`): a throw in an `'exit'` listener of `process.exit(0)`
with an `'uncaughtException'` listener runs it twice in Node (`UE` `UE`, status 0), once here and on `main`.
2026-12-07 (#635): twice here too — `exit()` whose `'exit'` emit throws, with no terminal, no fatal begun and no
exit-shaped value, leaves `exiting` as before, so the natural exit emits `'exit'` again (Node never reaches
`reallyExit`). Exit differential: 29 `thrown:exitExplicit/*:listeners` cells now Node's, pins dropped; `trapped [file]`
re-pinned (`UE` twice, its trap read once more than Node); `forged*` as before. Parity `timers/fatal-queued-timer`
`exit-listener-throws`.

Isolate host (ADR-0557) @ 1d3fc3c43, `node -e` v24.16.0:
`process.on('exit', () => { process.exitCode = 0 }); throw new Error('x')` →
host exit 1, Node 0 (both print the error). Compat ⚠️
`docs/public/compat/isolate-host.md`. Since PR #486 round 3 the isolate host takes Node's status there
(`exitCode ?? 1` as the fatal's `'exit'` listeners left it; a listener's throw after `exit(n)`: n) — corpus
`exit-listener-exit-code-after-fatal`, `exit-listener-throw-after-exit`; left there: the throw's missing `[eval]:1`
header (its `'uncaughtException'` routing: round 5, below). Kernel children (COI Workbench): since that round an entry's uncaught
throw ends with the listeners' `exitCode ?? 1` (`setKernelFatalStatusHook`; browser-unit
`owner-node-process-lifecycle` row `fatal-exit-listener-exit-code`, Node 5); a timer's fatal still exits 1 where Node
exits 5 (the probe's second row, `main` and PR #486 alike, review round 4). Since PR #486 round 5 a throw out of the
isolate host's natural `'exit'` is an uncaught exception, as in Node: an `'uncaughtException'` listener takes it, and a
`process.emit` that throws ends the run with 7. Left there: the `[eval]:1` header. Also left: `exit()` inside a listener
under an `_exiting` getter that is always false and a logging setter recurses until the deadline (`timeout` at 4 s; Node
and `main` 4; review round 5, not re-measured here).

Compat ⚠️ `docs/public/compat/process.md` "Throw from an `'exit'` listener"
and "Fatal throw with an `'exit'` listener that sets `exitCode`" (a
rejection already honours it).

2026-12-07, seen again in the #635 review (parity runner, one process, in-process kernel `node -e` vs live Node v24.16.0, merge-base `1f4e313a7`): `process.on('exit', () => { throw new Error('x') });
process.exit(2)` → Node: the report, exit 2; rifty: exit 1 (the isolate exits with the `exit()`'s
code, corpus `exit-listener-throw-after-exit`). Compat process.md "Throw from an `'exit'` listener" now says so.
Re-measured at #637's merge of #635 (ee06b95b6), same probe: unchanged (#635 lets an `exit()` live on only
when an `'uncaughtException'` listener takes the throw; this probe has none).

2026-12-10, called off (exit-output-seal PR): `process.exit(3)` whose `'exit'` listener throws, caught by the
caller (the process lives on). Queued before it: a microtask, a tick, a 0 ms timer, an `fs.readFile` callback,
each printing one line per stream. Node v24.16.0 10/10: `tick`, `microtask`, `timer`, `io` (both streams), status 3.
rifty COI kernel child, `main` and the PR alike, 10/10 with and without a nested Worker: `microtask` before `tick`,
no `io` line (the callback never runs). The io half, as read (not probed): `exit()` calls `completeSubmittedIo()`
before the listeners (`fs-io-submitted.ts`: every submitted request completes, no callback runs) and a called-off
exit does not undo it; Node joins its pool only at the real exit. The tick/microtask order is not placed.
Pinned: node-file COI `exit-output-seal-called-off-{worker,plain}`.

## Next

Owner runtime-js (ADR-0445 dispatch and exit path). Trigger: a claimed
consumer throwing or setting `exitCode` in `'exit'`. Parity first: both
rows above, plus a throw in `'exit'` with no `'uncaughtException'`
listener, and the timer/nextTick/entry origins of the fatal throw.
