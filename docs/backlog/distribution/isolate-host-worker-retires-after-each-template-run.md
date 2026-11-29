---
area: distribution
status: draft
title: A worker that ran one sandbox exec over a template retires, so every serial exec spawns a worker and compiles the guest bundle cold
created: 2026-11-29
why: On Linux x64 every `exec` over the four-library template lands on a freshly spawned worker (spawn on the consumer's thread, a cold compile of the guest bundle) — ~130 ms of a 1.8–2.7 s `exec` alone, once per worker per round at 4 / 8 at once; why the worker retires (resident memory after the run, or a sample taken before its isolate is disposed) is not established.
sources: [docs/backlog/distribution/reference/isolate-host-exec-phases/README.md, packages/isolate-host/README.md, ADR-0563, ADR-0572]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/src/protocol.ts, packages/isolate-host/src/pool.ts]
---

## Context

Measured 2026-11-29, Linux x64 under WSL2 (i5-13600KF, 20 threads, 27 GB), Node 24.16.0, main
`d57f31f18` + the phase probe (`scripts/exec-phases/`, `../reference/isolate-host-exec-phases/`):
one sandbox over the four-library `frozen` gzip artifact, 15 serial `exec`s each of an empty file,
pdf and xlsx — 15 / 15 calls on a worker spawned for them, one `retire` frame per call. At 4 and 8
at once: one spawn and one retire per worker per round (10 / 20 over 10 rounds), every call on a
worker spawned in its round. Workers' RSS peak 852–982 MiB alone (`memoryLimitMb` 503, an 87.5 MB
state restored, run and captured).

Where `child/main.ts` can send `retire` (RSS over `RECYCLE_RSS_BYTES`, 256 MiB, `protocol.ts`):
in `report()` — the call unwound, the worker otherwise idle — **before** the isolate's `dispose()`
(queued with `setImmediate`); in `leave()` → `sampleLeft()`, synchronously, also before that
dispose, and once more in a later `setImmediate` (after it); and every 25 ms while idle. `retire()`
sends once; the pool ends a retiring worker once its calls are settled (`pool.ts` `settleWorker`)
and places no call on it (`#placeFresh`). Which sample sent the frame was not recorded: the frame
shows RSS above 256 MiB at a sample that may precede the dispose (the 503 MiB isolate still
alive); it does not show what stays resident after it.

Cost per serial `exec` (medians, the probe, kept runs): the consumer's `spawn()` 18–19 ms alone
(53–62 ms at 8), on its thread; the bundle's compile 108–111 ms CPU (a new process has no code
cache) against 2.7–3.7 ms for the other calls of a worker in a round. Not measured: which sample
retired the worker; RSS after the dispose; macOS or Linux arm64.

Related: ADR-0563 (the watermark, an idle worker kept warm); ADR-0572 §1 (a worker holding a
template counts it in its RSS ceiling and idle watermark — the layer changes what stays resident).

## Question

Owner: distribution (isolate host). Why does the worker retire after each template run — memory
resident after the dispose, or a sample taken while the isolate is still alive — and is that the
intended price of the watermark? Trigger: the consumer's serial `exec` latency over a template, or
the template layer's pickup (its worker keeps the template resident, so the watermark is decided
there anyway).
