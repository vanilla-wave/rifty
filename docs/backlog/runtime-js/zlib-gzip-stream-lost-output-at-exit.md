---
area: runtime-js
status: draft
title: In-process, a zlib.createGzip() pipeline with nothing else pending loses its output — the run ends before the compressed bytes arrive (data loss)
created: 2026-11-29
why: rifty's Gzip runs on a web CompressionStream whose promise chain holds no event-loop ref, so a program whose only pending work is the gzip exits early and its callback, and every byte after it, never comes; Node's zlib work holds the loop
sources: [docs/backlog/runtime-js/stream-core-consumer-guard-rows.md]
code: [packages/runtime-js/src/builtins/zlib.ts]
---

## Context

Found by unit 8b's consumer rows (program `packages/isolate-host/tests/fixtures/streams-scenario/g-gzip.cjs`,
row «pipeline(src, createGzip(), sink) alone in the loop», its deadline unref'd so only the gzip can
hold the loop):

```js
pipeline(Readable.from([Buffer.from('hello '), Buffer.from('world')]), zlib.createGzip(), sink, cb);
```

- Node v24.16.0: `cb` runs (`args=2`), `zlib.gunzip` of the output gives `hello world`, the program
  ends after it.
- rifty, in-process (parity runner, seeded process, main `d57f31f18`): the run ends before `cb`; no
  line after the row, no `tail`. The same pipeline with any other pending timer completes (the
  program's other rows), so the loss is the missing loop hold, not the compression.
- Measured hosts: in-process (rifty's runtime in a Node realm, its run ended by rifty's keepalive
  drain): the output is lost. Workbench (a kernel-Worker child) and SDK (`project().run`): the
  pipeline completes — those hosts keep the loop alive by other means. The isolate host has no `zlib`
  (loud, ADR-0557). So the hold is missing in rifty's keepalive accounting; which product host ends a
  process on that accounting alone with `zlib` present is the in-process embedding.

`Gzip` (`zlib.ts:243`) writes into a `CompressionStream` and drains its readable in `drainCompressed`:
promises, not a ref'd handle. Fault: `unbounded-read` inverted — a silent truncation (honest outcome
violated). Compat: `zlib` streams row should read ⚠️ until fixed.

Dedup: no zlib item names the loop hold (`zlib-*.md`, goal `node-zlib-on-every-host`); zlib unit 3
(`zlib-node-lib-port`, Node's `lib/zlib.js` on the wasm engine) replaces this class, so its acceptance
should carry the row.

## Next

Owner: zlib unit 3 (`runtime-js/zlib-node-lib-port`), or a keepalive ref around `drainCompressed` if
the class must live longer. RED first: the 8b row (pinned today).
