---
area: distribution
status: draft
title: In the isolate host process.stdin never ends, so a program that waits for stdin's 'end' exits 0 without its output
created: 2026-11-29
why: the isolate has «no stdin» (README, compat isolate-host.md identity row ⚠️), but its process.stdin neither ends nor throws; Node with no input ends stdin at once, so code after 'end' runs there and silently never runs here
sources: [docs/backlog/runtime-js/stream-core-consumer-guard-rows.md, packages/isolate-host/README.md]
code: [packages/isolate-guest/src/guest/entry.ts]
---

## Context

Found by unit 8b's consumer rows (program `packages/isolate-host/tests/fixtures/streams-scenario/g-process-stdio.cjs`,
row «finished(process.stdin)», which calls `process.stdin.resume()`):

- Node v24.16.0, stdin an empty pipe (the carrier's oracle, `inNode`): `finished` calls back
  (`args=0`) once stdin ends.
- rifty isolate host (`exec`, main `d57f31f18`): no callback (row `TIMEOUT`); a program doing its work
  in `process.stdin.on('end')` prints nothing and exits 0.

`packages/isolate-host/README.md` says «There is no stdin», and `exec`'s `stdin` option is
`NotImplementedError` (compat row ❌); the guest object itself is neither ended nor loud. Fault:
`provenance-lie` (a normal exit that skipped work).

Dedup: compat `isolate-host.md` identity row (⚠️, values only); `isolate-host-sandbox-uncarried-mechanisms`
(the worker's own stdin, not the guest's) — no match.

## Next

Owner distribution (isolate host): an ended `process.stdin` (Node's view of no input), or a loud one.
RED first: the 8b row.
