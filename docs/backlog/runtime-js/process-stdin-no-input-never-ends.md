---
area: runtime-js
status: draft
title: process.stdin with no input never ends on the isolate, Workbench and SDK hosts, so a program that waits for stdin's 'end' never gets it
created: 2026-11-29
why: Node ends stdin at once when it has no input (an empty pipe, /dev/null); rifty's process.stdin on these hosts neither ends nor throws, so code after 'end' silently never runs (isolate, SDK: the run exits 0 without it) or the program never exits (Workbench: a resumed stdin holds the child)
sources: [docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md, packages/isolate-host/README.md]
code: [packages/runtime-js/src/builtins/process-stdin-reader.ts, packages/isolate-guest/src/guest/entry.ts, packages/isolate-guest/src/guest/stdin-fd.ts]
---

## Context

Found by unit 8b's consumer rows (program `packages/isolate-host/tests/fixtures/streams-scenario/g-process-stdio.cjs`,
row «finished(process.stdin)»: `finished(process.stdin, cb); process.stdin.resume()`), main
`d57f31f18`, against live Node v24.16.0 with the same stdin:

| host | rifty's stdin | Node | rifty |
|---|---|---|---|
| isolate (`exec`) | none («There is no stdin», README) | empty pipe: `cb` `args=0` | no `cb` (row `TIMEOUT`) |
| Workbench (child spawned with stdin `ignore`) | `ignore` | `/dev/null`: `cb` `args=0` | no `cb`; without the row's `pause()` cleanup the program never exits (carrier cap, 120 s) |
| SDK (`project().run`) | none | empty pipe: `cb` `args=0` | no `cb` (row `TIMEOUT`) |
| in-process (seeded, empty stdin) | ended | — | `cb` (`args=1`: 8c) |
| `child_process.spawn` child, stdin `'ignore'` (parity `child-worker`, PR #620 review) | `ignore` | `/dev/null`: `fs.readSync(0)` → `0`; a `node:wasi` guest's `fd_read(0)` → EOF | both never return (case timeout) |

Fault: `provenance-lie` (a normal exit that skipped work) on the isolate and SDK; a hang on Workbench
and in a spawned child's synchronous reads (`fs.readSync(0)`, `node:wasi` guest stdin: compat `wasi.md` ⚠️ row).

Dedup: compat `isolate-host.md` identity row (⚠️, values only); `node-stdin-program` (`node -` reads
the program from stdin); `fs-read-stdin-turn` — none covers a stdin with no input.

## Next

Owner runtime-js (process stdin; isolate guest for its host): an ended `process.stdin` when there is
no input, as Node's. RED first: the 8b row.

PR #516 (2026-12-06): on the isolate an async read of fd 0 (`fs.read`, a stream over it, whatever `fs` it is given)
is `NotImplementedError('isolate-host.fs.read-stdin')` at the guest's stdin source (`stdin-fd.ts`), past rifty's own
checks; it never called back. Pins: `isolate-host/tests/fs-streams.test.ts` (fds). An ended stdin deletes it with
its pins (Node's read of it is then `0`).
