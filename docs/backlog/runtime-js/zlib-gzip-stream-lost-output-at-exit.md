---
area: runtime-js
status: draft
title: With nothing else pending, rifty's gzip (a zlib.createGzip() pipeline, zlib.gzip) can lose its output — the run ends before the compressed bytes arrive (data loss); seen in-process and in a kernel-Worker child
created: 2026-11-29
why: rifty's Gzip runs on a web CompressionStream whose promise chain holds no event-loop ref, so where a host ends the run on that accounting alone, a program whose only pending work is the gzip can exit early and its callback, and every byte after it, never comes; Node's zlib work holds the loop
sources: [docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md]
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
- rifty on the parity runner's in-process host (`runInRifty`, seeded process, one run at a time,
  2026-11-30, 8b branch `9b440aec8`, load average 9–13): `g-gzip-alone` itself, 50 runs — 38 printed
  nothing (the run ended before its `cb`), 3 printed the row and ended before the tail, 9 completed. The
  same pipeline as the last row of a ten-row program (`g-gzip` before it was split out, 50 runs, same
  day, load average about 5): 44 / 5 / 1. A race between the run's end and the compressed bytes: no
  pin, the program is not run in-process (`consumer-guards.test.ts`); the other Gzip rows are. With
  another pending timer the pipeline completes (those rows), so what is lost is the loop hold.
- Also on the runner's `child-worker` kind (a forked physical-worker child): `zlib.gzip('x', cb)` as the
  child's only pending work, its `cb` never ran and the child exited 0 (`process/callback-throw-uncaught-child`
  once its 100 ms keepalive timer was removed, PR #626 CI run 47761792224, 2026-12-07; not reproduced
  in 3 local runs). That case now holds its loop until the throw is reported.
- COI Workbench, plain guest (`node main.cjs` on `hidden-empty`, temporary browser-unit spec, Node oracle
  beside it; 2026-12-09, PR esm-tla-cycle-and-exit `t3/esm-tla-cycle-and-exit`, load average 10–22): a 4 MiB
  `zlib.gzip(input, cb)` and the `pipeline(…, createGzip(), sink, cb)` above, each the only pending work —
  8/8 runs each print `cb`'s row and exit 0, as Node. Not reproduced on the product's COI route; the
  `child-worker` miss's cause is not established: `zlib.ts` still holds no loop ref while the
  `CompressionStream` runs (this item's why), and `toolchain-build/parity-child-worker-native-port-ref`
  explains only a listener-less port's early exit there.
- The in-process host is a test harness, not a shipped host. The `child-worker` kind is not: it runs the
  product kernel Worker launch (`program`, `run-in-rifty.ts` `expectedLaunchKind`), the path a forked
  child takes, here inside the Node harness. Whether Workbench or the SDK loses output here is not known: on Workbench and the SDK the pipeline completed in every run made (its row is green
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
the class must live longer. RED first: a run whose outcome is fixed (today it races; unit 8b pins none)
— in-process, or a `child-worker` child whose only pending work is `zlib.gzip`.
