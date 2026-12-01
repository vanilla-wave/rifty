---
area: runtime-js
status: draft
title: Readable defers its steps on microtasks where Node uses process.nextTick
created: 2026-11-29
why: Node's Readable runs flow, 'readable', 'end', read-more and 'close' on process.nextTick, ahead of promise jobs, and emits a push's 'data' synchronously; until the exit rifty runs all of them as microtasks, so their order against promises differs, and its async iterator depends on the microtasks.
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
that reaction run. Node's iterator pulls through `'readable'`/`read()` instead. The steps were kept microtasks. Once
the process is exiting a stream does what Node's does with no tick (PR #486 rounds 5 to 10: `once-exiting.ts`,
`node-flowing.ts`, the exit differential's stream families; a push to a flowing stream after `exit()` prints, a stream
first piped there does not flow) — not this item's any more.

Left at the exit (`main` the same): a refused step latches nothing. Node's `resume()` sets `resumeScheduled` before its
refused tick, so a later `push` after `_exiting` is cleared emits no `'data'`: `process._exiting = true;
const r = new (require('stream').Readable)({ read() {} }); r.on('data', (d) => console.log('d', String(d)));
process._exiting = false; r.push('a')` → Node prints nothing, here `d a` (re-run 2026-12-01).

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
