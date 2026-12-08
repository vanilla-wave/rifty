---
area: runtime-js
status: draft
title: process.stdin with no input never ends on the isolate and SDK hosts, so a program that waits for stdin's 'end' never gets it
created: 2026-11-29
why: Node ends stdin at once when it has no input (an empty pipe, /dev/null); rifty's process.stdin on these hosts neither ends nor throws, so code after 'end' silently never runs (isolate, SDK: the run exits 0 without it)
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
| Workbench (child spawned with stdin `ignore`) | `ignore` | `/dev/null`: `cb` `args=0` | fixed (PR #620): `cb` `args=1` (8c) |
| SDK (`project().run`) | none | empty pipe: `cb` `args=0` | no `cb` (row `TIMEOUT`) |
| in-process (seeded, empty stdin) | ended | — | `cb` (`args=1`: 8c) |

Fault: `provenance-lie` (a normal exit that skipped work) on the isolate and SDK.

Dedup: compat `isolate-host.md` identity row (⚠️, values only); `node-stdin-program` (`node -` reads
the program from stdin); `fs-read-stdin-turn` — none covers a stdin with no input.

## Next

Owner runtime-js (process stdin; isolate guest for its host): an ended `process.stdin` when there is
no input, as Node's. RED first: the 8b row.

PR #516 (2026-12-06): on the isolate an async read of fd 0 (`fs.read`, a stream over it, whatever `fs` it is given)
is `NotImplementedError('isolate-host.fs.read-stdin')` at the guest's stdin source (`stdin-fd.ts`), past rifty's own
checks; it never called back. Pins: `isolate-host/tests/fs-streams.test.ts` (fds). An ended stdin deletes it with
its pins (Node's read of it is then `0`).

PR #620 (2026-12-07): a `child_process.spawn` Worker child with stdin `'ignore'` gets EOF at once
(`forwardWorkerStdio` ends its stdin; parity `child_process/stdin-ignore-eof`: `fs.readSync(0)` → `0`,
`process.stdin` `'end'`): the Workbench row is closed (re-pinned to the in-process outcome).

`node:wasi` (PR #620): a guest's fd 0 read goes through `fs.readSync(0)`; where that hits `fs.readSync.stdin` /
`fs.stdin` (no synchronous stdin: isolate `exec`, SDK `run`, a no-COI or same-realm child) the guest reads EOF, as
on main. Right where the process has no stdin (isolate, SDK take none; a child with stdin `'ignore'`: Node EOF). Open:
the realm cannot tell that from stdin delivered only asynchronously — a no-COI child's push port, a same-realm child's
`SameRealmStdinPipe`, a REPL worker's `pushStdin` — there the guest silently misses what the parent writes to
`child.stdin`, as on main (Node reads it). An end-of-input signal (this item's fix) lets `wasi.ts` `NO_SYNC_STDIN` go: no stdin → EOF from
the source, async-only stdin → the loud gap.

2026-12-07 (isolate stdout/stderr made the core's own streams): this item owns what stays of the members exception
(8b README §Decisions; `isolate-guest/src/guest/stream-members.ts`: stdin's `readable`) and its four `stream-lifecycle`
hang pins (`owner`: the guest cleared `readable`, then read or finished a `compose`/`Duplex.from` over stdin). A stdin that
is the core's `Readable` with an input source (empty in `exec`) deletes both.
