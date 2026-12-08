---
area: distribution
status: draft
title: Brotli dependency-snapshot production still holds the caller's thread one metablock at a time (≈ 6 s on the Vite TAR)
created: 2026-12-07
why: a browser page or Node service calling produceDependencySnapshot({ encoding 'br' }) stalls for seconds per metablock; ADR-0546 asks embedders to use a Worker, the package ships none
sources: [PR t3/dep-snapshot-brotli-blocks, ADR-0546, docs/backlog/distribution/reference/brotli-snapshot-production-evidence.md]
code: [packages/workbench/src/glue/brotli-in-turns.ts, packages/workbench/src/glue/dep-snapshot-producer.ts]
---

## Context

Since `t3/dep-snapshot-brotli-blocks` the q11 encode runs in 256 KiB steps with a macrotask turn
between them. Bytes are one-shot's. The longest hold is one encoder metablock: about 5.9 s on the
committed Vite TAR and 2.1 s on the pdf-lib TAR (i5-13600KF, Node 24, evidence doc §Encoding in
turns). Smaller chunks do not shorten it. Total time is unchanged (≈ 1 min for Vite).

No product caller today: the producer is public API only, and the playground does not call it.

## Question

Should production never run on the caller's thread, through a library-shipped worker entry: a
browser Worker (works without COI, transfer only) and Node `worker_threads`, with the same WASM
encoder so bytes stay host-independent? What does that cost: a worker start, a second evaluation of
the 1.36 MB inline module, and an entry embedders' bundlers must resolve?

Trigger: an embedder reports the stutter, or production moves into the playground.

Dedup: `epics/cold-npm-install-speedup.md` rejects worker-offload *decompress* during install (a
different path); no match in `docs/process/traps.md` or ADR §Declined concepts (grep `brotli`,
`Worker`, `producer`, 2026-12-07).
