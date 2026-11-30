---
area: runtime-js
status: draft
title: Readable defers its steps on microtasks where Node uses process.nextTick
created: 2026-11-29
why: Node's Readable runs flow, 'readable', 'end', read-more and 'close' on process.nextTick, ahead of promise jobs, and emits a push's 'data' synchronously; rifty runs all of them as microtasks, so their order against promises differs, a stream written after exit() or a fatal loses its output, and its async iterator depends on the microtasks.
sources: [docs/public/compat/streams.md, docs/adr/distribution/0557-run-guest-code-in-a-disposable-child-process-holding-a-rifty-v8-isolate-isolated-vm.md]
code: [packages/io/src/streams/readable.ts, packages/io/src/streams/once-exiting.ts, packages/io/src/deferral.ts, packages/io/src/streams/callable-constructor.ts]
---

## Context

Found 2026-11-29 in PR #486 (review round 1): `@riftydev/io` `Readable` schedules `scheduleFlow`,
`scheduleReadable`, `requestEnd`, `scheduleReadMore` and the `destroy()` `'close'` with `queueMicrotask`
(and `'readable'`'s first read, `callable-constructor.ts`); Node v24.16.0 uses `process.nextTick` (`lib/internal/streams/readable.js`: `resume_`,
`emitReadable_`, `endReadableNT`, `maybeReadMore_`; `destroy.js`: `emitCloseNT`; checked in the binary's own sources). `Writable` already defers on
`process.nextTick`. Node's `addChunk` emits a push's `'data'` synchronously when the stream flows with an empty
buffer, was read before (`kSync` clear) and has a `'data'` listener; rifty always flows it in a microtask.

Moving them to `process.nextTick` (commit `dae60e94d` on that branch) made parity `events/internal-removal-name`
run out of heap (CI `unit-and-conformance (parity)`, 4 GB, ~25 min; locally `runCode` timeout): rifty's async
iterator (`createAsyncIterator`) consumes in flowing `'data'` mode and stops the source from a promise reaction
(`break` → `return()` → `pause()`); with every flow step a tick, a source pushing synchronously forever
(`new Readable({ read() { this.push('a') } })` + `for await … break` with `destroyOnReturn: false`) never lets
that reaction run. Node's iterator pulls through `'readable'`/`read()` instead. The steps were kept microtasks.
Review round 2 then showed that dropping every deferred step once exiting (`dae60e94d`'s successor) lost output Node
prints (a push to a flowing stream, a `PassThrough` piped to stdout written in an `'exit'` listener). Now only the
steps Node puts on a tick are skipped once `process._exiting` (`node-tick.ts`: a resume — `'data'` listener,
`resume()`, `Readable.from`'s start —, `'readable'`, `'end'`, read-more, `destroy()`'s `'error'`/`'close'`); a push's
flow and the iterator's start (Node reads directly) still run. Measured by the isolate host's exit differential
(`distribution/reference/isolate-host-exit-differential.md`): 0 cells where `main` equals Node and head does not.
Its declared stream cells are this item's: a stream written in an `'exit'` listener after `exit()` or a fatal loses
its output (the microtask runs after the terminal; Node emits synchronously), and a stream first piped there flows
(Node's fresh stream has `kSync` set and only buffers).

A refused step latches nothing (PR #486 review round 3, not worse than `main`): Node's `resume()` sets
`resumeScheduled` before its refused tick, so a later `push` after `_exiting` is cleared emits no `'data'`;
`process._exiting = true; const r = new (require('stream').Readable)({ read() {} }); r.on('data', (d) => console.log('d', String(d)));
process._exiting = false; r.push('a')` → Node prints nothing, `main` and this branch `d a`.

Open: the order of a `Readable` step against promise jobs is not measured against Node; the iterator would have
to pull as Node's before the steps can move. Tick-vs-microtask order is `runtime-js/next-tick-order-as-node` (PR #491, merged:
today's streams schedule through `queueMicrotask` in ~10 places, `nextTick` only in `writable.ts`); the Node stream-source
port (that track's unit 8c) replaces this code — no order alignment here. Owner: runtime-js (streams, `@riftydev/io`). Trigger: a stream
parity row ordering a `Readable` event against a promise, or the iterator's next change.

Dedup 2026-11-29: no item on Readable's scheduling primitive (searched «queueMicrotask» with «readable»/«stream»
in `docs/backlog`, `docs/public/compat/streams.md`); neighbour `perf/io-stream-single-schedule-drain` (cost, not
order). No §Declined concepts row.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
