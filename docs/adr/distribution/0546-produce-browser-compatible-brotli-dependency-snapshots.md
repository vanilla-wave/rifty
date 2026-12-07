# ADR 0546: Produce browser-compatible Brotli dependency snapshots

Status: Accepted
Date: 2026-10

## Context

The user selected built-in Brotli production for embedders, preserving gzip
callers and browser-compatible root API. Chromium 148 lacks Brotli
CompressionStream. HTTP decoding already works; no reader codec is needed.

## Decision

Extend `ProduceDependencySnapshotOptions` with `encoding?: 'gzip' | 'br'`;
omission selects gzip. `ProducedDependencySnapshot.contentEncoding` names the
actual representation. Reject unknown encodings before acquisition. Identity
still hashes decoded TAR; pin/replay validation and 128 MiB bounds remain.

Lazy-import pinned `brotli-compress@2.2.2`, quality 11, for Brotli only. Its
inline WASM ESM entry runs in Node and browsers with no external WASM URL or
caller codec. Keep native CompressionStream for gzip. Fail encoder errors
visibly; no disguised fallback. Quality is an implementation choice, no knob.

Supersedes only ADR-0387's tar.gz-only return, CompressionStream-only encoder
and no-new-dependency constraints. Root API, host compatibility and pin rules
remain. DEC-2 independent critic (2026-10-23): clear; external recompression,
Node-only and CompressionStream-only cannot meet the selected result.

## Corrections

- 2026-10-23: Use quality 11 instead of 6. One-time production CPU is secondary
  to download size; the Vite TAR is ~22% smaller than gzip (~5% at quality 6).
  Quality remains internal; no caller knob.
- 2026-12-07: Encode through the same package's streaming API, 256 KiB of TAR a
  call, a macrotask turn between calls: one-shot bytes (byte-equal on the Vite
  and pdf-lib TARs), but the caller is no longer held for the whole encode.

## Consequences

Inline module is 1,360,947 B, fetched/evaluated on Brotli demand in a splitting
bundler. It runs WASM CPU on the caller's thread one metablock at a time: the longest
hold is about 6 s on the Vite TAR, 2.1 s on the 21.8 MiB pdf-lib TAR (i5-13600KF,
Node 24), not the whole encode; a page still stutters up to that long, so browser
embedders should run production in a Worker. The turn is a posted message (no
timer throttling in a hidden tab). brotli-compress@2.2.2 instantiates its WASM
without a single-flight, so the producer warms it once per realm before any
stream; other code in the realm calling it cold at the same moment can still swap
the instance under a live stream (a throw or wrong bytes). Quality 11 on the
existing Vite TAR: 27,831,808 B → 7,635,659 B, ~39 s on the decision's host; gzip
9,770,964 B. Re-measured 2026-12-07 (i5-13600KF, Node 24) on the committed Vite TAR:
7,634,849 B in 60–78 s at load average 3–16, about 2.2–2.9 s/MiB; 128 MiB would take
roughly 5–6 minutes at that rate under such load (extrapolation, not a measured maximum-size run). No universal
compression ratio/performance claim. Measurements and executable proof:
`docs/backlog/distribution/reference/brotli-snapshot-production-evidence.md`.

Serve Brotli with HTTP Content-Encoding, gzip alternative, negotiated cache
variants. Raw `.tar.br` is not admitted. No default asset migration.
