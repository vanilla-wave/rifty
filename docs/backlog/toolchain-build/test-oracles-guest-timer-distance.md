---
area: toolchain-build
status: draft
title: A timer-distance oracle in a parity case's guest program reaches CI unseen by any static stage
created: 2026-12-07
why: a careless new parity case whose printed output rides the distance between two guest timers, or a timer and an I/O/worker completion, reaches CI as a flake no static stage reds; #623 (4 ms apart, red twice in 70 min, real Node too) was one of 19 such programs found by hand
epic: ci-throughput-5x
sources: [https://github.com/rifty-labs/rifty/issues/623, docs/backlog/epics/ci-throughput-5x/map.md]
code: [tools/checks/test-oracles.mjs, tools/node-parity-runner/cases/stream/readable-async-helpers-concurrency.case.ts]
---

## Context

Same class as the map's "Clocks in guest programs" entry (`map.md`, Items); this is its open part.

`check:test-oracles` (map unit 3, #534) scans test files and the helpers they import, by AST; its
header lists "Not seen: guest code in strings". A parity case's program is a string, in four
carriers: `code` in `tools/node-parity-runner/cases/**/*.case.ts`, child/worker scripts in
`setup.files`, eval argv strings, shared preludes (`cases/stream/stream-hook-ways.ts`), often built
with `${}` from constants.

The class (#623's fix branch `t3/parity-guest-clocks`, every program read, 2026-12-07; its PR body
lists the 58 harmless with a reason each): of 77 programs with a guest timer, 19 printed output that
depends on a timer's distance — two timers armed at different moments (#623: `delay((5 - x) * 4)`,
then `completion[0] !== 1`), a print window racing pool I/O, a worker's 300 ms message racing the
parent's exit, watchdogs that print a `timeout` row, two timers from one synchronous block on the
isolate guest (each armed by its own host call, so their order is not fixed there). That branch
rewrote them by cause: `stream/` `readable-async-helpers-concurrency`, `readable-wrap`,
`stream-hook-duplex`, `stream-hook-sync-throw`; `fs/` `callback-phase-order`, `dir-read-turns`,
`read-stream-abort-destroy`, `watchfile-transitions`, `write-stream-chunk-kinds-end-semantics`,
`write-stream-destroy-events`; `worker_threads/` `handle-listener-reference`,
`handle-napi-rs-unref`, `handle-reference-api`, `handle-remove-all-listeners`, `stdio-exit-order`;
`process/` `callback-throw-uncaught-child`, `tty-resize`; `child_process/exec-file`;
`modules/cjs-cycle-import-of-inflight`. 58 are harmless: keepalives, pure delays before tick-bound
state, timers armed in one synchronous block on hosts that fire them by expiry (Node, Chromium).

Threat model for whatever reds it: a careless new case, not a deliberate one (ADR-0585 §Known
limits).

## Question

What makes a careless new distance oracle in a guest program red before merge? Candidates, none
decided: a static rule over the four carriers (with a pin list or a stated-reason mark for today's
58 harmless programs), a parity-runner-side check, a run with perturbed guest timers. Owner:
toolchain-build. Trigger: the next guest-clock signature in flake-sentry, or map unit 3's next PR.
