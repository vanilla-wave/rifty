---
area: runtime-js
status: draft
title: Readable defers its steps on microtasks where Node uses process.nextTick
created: 2026-11-29
why: Node's Readable runs flow, 'readable', 'end', read-more and 'close' on process.nextTick, ahead of promise jobs; rifty's run as microtasks, so their order against promises differs, and its async iterator depends on that.
sources: [docs/public/compat/streams.md, docs/adr/distribution/0557-run-guest-code-in-a-disposable-child-process-holding-a-rifty-v8-isolate-isolated-vm.md]
code: [packages/io/src/streams/readable.ts, packages/io/src/streams/defer-tick.ts]
---

## Context

Found 2026-11-29 in PR #486 (review round 1): `@riftydev/io` `Readable` schedules `scheduleFlow`,
`scheduleReadable`, `requestEnd`, `scheduleReadMore` and the `destroy()` `'close'` with `queueMicrotask`
(`deferStep`, `defer-tick.ts`); Node v24.16.0 uses `process.nextTick` (`lib/internal/streams/readable.js`: `resume_`,
`emitReadable_`, `endReadableNT`, `maybeReadMore_`; `destroy.js`: `emitCloseNT`; checked in the binary's own sources). `Writable` already defers on
`process.nextTick` (`deferTick`).

Moving them to `process.nextTick` (commit `dae60e94d` on that branch) made parity `events/internal-removal-name`
run out of heap (CI `unit-and-conformance (parity)`, 4 GB, ~25 min; locally `runCode` timeout): rifty's async
iterator (`createAsyncIterator`) consumes in flowing `'data'` mode and stops the source from a promise reaction
(`break` → `return()` → `pause()`); with every flow step a tick, a source pushing synchronously forever
(`new Readable({ read() { this.push('a') } })` + `for await … break` with `destroyOnReturn: false`) never lets
that reaction run. Node's iterator pulls through `'readable'`/`read()` instead. The steps were kept microtasks;
once the process is exiting none runs (`process._exiting`), as in Node.

Open: the order of a `Readable` step against promise jobs is not measured against Node; the iterator would have
to pull as Node's before the steps can move. Owner: runtime-js (streams, `@riftydev/io`). Trigger: a stream
parity row ordering a `Readable` event against a promise, or the iterator's next change.

Dedup 2026-11-29: no item on Readable's scheduling primitive (searched «queueMicrotask» with «readable»/«stream»
in `docs/backlog`, `docs/public/compat/streams.md`); neighbour `perf/io-stream-single-schedule-drain` (cost, not
order). No §Declined concepts row.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
