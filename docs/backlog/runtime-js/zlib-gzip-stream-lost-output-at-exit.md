---
area: runtime-js
status: draft
title: On the parity runner's in-process host a zlib.createGzip() pipeline with nothing else pending can lose its output — the run ends before the compressed bytes arrive (data loss)
created: 2026-11-29
why: rifty's Gzip runs on a web CompressionStream whose promise chain holds no event-loop ref, so where a host ends the run on that accounting alone, a program whose only pending work is the gzip can exit early and its callback, and every byte after it, never comes; Node's zlib work holds the loop
sources: [docs/backlog/runtime-js/stream-core-consumer-guard-rows.md]
code: [packages/runtime-js/src/builtins/zlib.ts]
---

## Context

Found by unit 8b's consumer rows (program `packages/isolate-host/tests/fixtures/streams-scenario/g-gzip-alone.cjs`,
its deadline unref'd so only the gzip can hold the loop):

```js
pipeline(Readable.from([Buffer.from('hello '), Buffer.from('world')]), zlib.createGzip(), sink, cb);
```

- Node v24.16.0: `cb` runs (`args=2`), `zlib.gunzip` of the output gives `hello world`, the program
  ends after it (300/300 sequential and 300/300 at 16 in parallel).
- rifty on the parity runner's in-process host (`runInRifty`, seeded process; measured 2026-11-30 at
  the 8b branch): one program of ten rows whose last is this one, 50 runs: 44 ended before its `cb`,
  5 printed its line but ended before the tail, 1 completed. It is a race between the run's end and the
  compressed bytes, so it cannot be pinned, and the program is not run in-process
  (`consumer-guards.test.ts`); the other Gzip rows are. The same pipeline with another pending timer
  completes (the program's other rows), so what is lost is the loop hold, not the compression.
- The in-process host is a test harness, not a shipped host. Whether a shipped host loses output here
  is not known: on Workbench and the SDK the pipeline completed in every run made (its row is green
  there), and why they keep the run alive long enough was not investigated. The isolate host has no
  `zlib` (loud, ADR-0557).

`Gzip` (`zlib.ts:243`) writes into a `CompressionStream` and drains its readable in `drainCompressed`:
promises, not a ref'd handle. Fault: `unbounded-read` inverted — a silent truncation (honest outcome
violated). Compat: `zlib` streams row should read ⚠️ until fixed.

Dedup: no zlib item names the loop hold (`zlib-*.md`, goal `node-zlib-on-every-host`); zlib unit 3
(`zlib-node-lib-port`, Node's `lib/zlib.js` on the wasm engine) replaces this class, so its acceptance
should carry the row.

## Next

Owner: zlib unit 3 (`runtime-js/zlib-node-lib-port`), or a keepalive ref around `drainCompressed` if
the class must live longer. RED first: an in-process run of the program whose outcome is fixed (today it races; unit 8b pins none).
