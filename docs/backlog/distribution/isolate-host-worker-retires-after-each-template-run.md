---
area: distribution
status: draft
title: A worker that ran one sandbox exec over a template retires, so every serial exec spawns a worker and compiles the guest bundle cold
created: 2026-11-29
why: On Linux x64 every `exec` over the four-library template lands on a freshly spawned worker (spawn on the consumer's thread, a cold compile of the guest bundle) — ~130 ms of a ~2 s `exec` alone, once per worker per round at 4 / 8 at once — because the 256 MiB idle watermark (ADR-0563) is far below what a worker that handled an 87.5 MB state holds, before and after its isolate's dispose.
sources: [docs/backlog/distribution/reference/isolate-host-exec-phases/README.md, packages/isolate-host/README.md, ADR-0563, ADR-0572]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/src/protocol.ts, packages/isolate-host/src/pool.ts]
---

## Context

Measured 2026-11-29, Linux x64 under WSL2 (i5-13600KF, 20 threads, 27 GB), Node 24.16.0, main
`d57f31f18` + the phase probe (`scripts/exec-phases/`, `../reference/isolate-host-exec-phases/`):
one sandbox over the four-library `frozen` gzip artifact, 15 serial `exec`s each of an empty file,
pdf and xlsx — 15 / 15 calls on a worker spawned for them, one `retire` frame per call. At 4 and 8
at once: one spawn and one retire per worker per round, every call on a worker spawned in its round.

The cause: `child/main.ts` sends `retire` when an idle worker's RSS is above `RECYCLE_RSS_BYTES`
(256 MiB, `protocol.ts`) — in `report()` before the isolate's `dispose()`, in `leave()` →
`sampleLeft()`, and every 25 ms while idle; the pool ends a retiring worker once its calls are
settled (`pool.ts` `settleWorker`). A worker that handled one template `exec` (an 87.5 MB state
parsed from a ~117 MB line, decoded, copied into a 503 MiB isolate, captured, framed) is far above
it at every one of those samples:

- the PR #500 external review (round 1, 2026-11-29): RSS 768–853 MiB at the `report()` check,
  586–670 MiB after the dispose; a worker built from before PR #488 (`fcb7bbb31^1`) the same
  (930 / 747 MiB);
- the probe's `rss=1` mode (the `retire` frame held back so the worker can be sampled; reference
  README §The worker retires, W7, kept runs): pdf 979 MiB at the `retire`, 710 MiB 200 ms after the
  exit frame (isolate disposed), 705 MiB after a full `gc()` of the worker's heap; xlsx 879 / 690 /
  685; kept alive, the worker grows by 87–137 MiB per further `exec` (pdf 705 → 1 274 MiB after six).

So any sample retires it; the check has existed since the pool was introduced (`641a3b4ed`,
2026-11-19) — not a regression of #488.

Cost per serial `exec` (medians, the probe, kept runs): the consumer's `spawn()` 18–22 ms alone
(24–36 ms at 4, 47–49 at 8; round 2), on its thread; the bundle's compile 109–114 ms CPU (a new process has no code
cache) against 2.7–4 ms for the other calls of a worker in a round. Not measured: macOS or
Linux arm64; where the retained ~700 MiB lives (allocator retention vs live memory) and whether it
returns (`malloc_trim`).

Related: ADR-0563 (the watermark, an idle worker kept warm); ADR-0572 §1 (a worker holding a
template counts it in its RSS ceiling and idle watermark). What keeps the worker above the line today is
what the 117 MB JSON / base64 path leaves; the layer removes that path, so whether a worker would still
retire under it is open (~320 ms of a projected pdf `exec` hangs on it, the reference README §Projections).

## Question

Owner: distribution (isolate host). Is a fresh worker per template `exec` the price the 256 MiB
watermark should keep (a worker's resident memory bounded between turns), or should a worker that
served a template stay warm — bounded how? Trigger: the consumer's serial `exec` latency over a
template, or the template layer's pickup (ADR-0572 counts held templates in the watermark; the retire is re-measured there).
