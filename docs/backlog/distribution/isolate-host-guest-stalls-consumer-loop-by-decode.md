---
area: distribution
status: draft
title: A guest without an escape stalls the consumer's event loop for seconds through a host-function value it makes the consumer decode
created: 2026-12-09
why: One run with host functions can hold the consumer's event loop for seconds per call (7.75 s measured at load 20–30), call after call; ADR-0563 §7 bounds a neighbour by the worker's shared resources, and the consumer's own thread is in none of its rows — this lever is the guest's and unbounded.
sources: [docs/public/trust-model.md, docs/adr/distribution/0591-give-a-run-the-consumer-s-own-functions-called-by-guest-code-over-the-worker-wire-at-most-once.md, docs/adr/distribution/0563-run-runcode-in-a-pool-of-long-lived-worker-processes-each-hosting-many-isolates.md, docs/public/compat/isolate-host.md, packages/isolate-host/README.md]
code: [packages/isolate-guest/src/host-values.ts, packages/isolate-host/src/host-calls.ts, packages/isolate-host/src/pool.ts]
---

## Context

Observed in the external review of PR #725 (host functions, ADR-0591), 2026-12-09, linux-x64 WSL2,
20 cores, Node 24.16.0, under `flock /tmp/rifty-heavy.lock`, the machine shared (load named per row):

- `HostCalls.frame` decodes a `call` frame's value with `decodeHostValue` synchronously in the
  consumer's frame handler (`pool.ts` channel `data` → `FrameReader.push` → `#onFrame`), before
  the run's liveness is checked: a late `call` of a settled run pays the full decode too. 32 MiB
  encoded (the per-value and per-run in-flight bound) of tiny items, made by a guest that does not escape, end to end through `runCode` (the consumer's longest loop gap
  sampled every 5 ms), after PR #725's 3× decoder speedup (duplicate keys checked on the object, no
  `Set`; 9.4 → 2.9 s for 3.4 M keys in one process at load ~33): one object of 3.4 M keys — gap
  7.75 s (load 20–30); an array of 6.7 M empty objects — 3.4 s (same run). Decode alone, same
  speedup: 6.8–10.8 s and 1.5–2.0 s at load 32–43; before it 13.6 s (keys, load 24). Memory,
  approximate, any load: heap +269–434 MiB, RSS up to +0.6 GiB per such value.
- The README's «rate-limit in your function» does not bound it: the decode runs before the
  function is called; the consumer's only lever is how many runs with functions it runs at once.
- A guest repeats it call after call (64 calls and 32 MiB encoded in flight per run).
- Consequence: the consumer reads every other run's frames late; past a deadline they read as
  `timeout` (compat isolate-host «A consumer whose event loop is starved past a call's deadline» ⚠️,
  `distribution/isolate-host-starved-deadline-outcome` for the read-order half). Until host
  functions a non-escaped guest had no such lever: a sandbox run's state decode, the other
  guest-made input the consumer decodes, stalled the loop 21 ms for 50 000 empty files (load ~18;
  100 000 of those names are refused `ERR_FS_SNAPSHOT_TOO_LARGE` at the default `maxFsBytes` 64 MiB,
  ~130 000 short root entries fit by the codec's entry cost — tens of ms, not measured), same machine.
- Declared in PR #725 only (README §Host functions «Decoded in your process…», trust model
  §Isolate host, compat row above, ADR-0591 §6) — manager decision 2026-12-09, reversible; the
  choice of a bound is the user's.

## Question

Should rifty bound what a guest costs the consumer's event loop through host-function values —
one stall's length, or a run's total share of the loop — and how?

0. Leave it declared only (README, trust model, compat; today's state).
1. A per-value item/key count limit (a new contract limit beside 32 MiB / nesting 64; bounds one
   stall, not a run's total — at a threshold low enough for short stalls it refuses legitimate
   data, e.g. an array of 2 M numbers, 18 MiB encoded).
2. Decoding in slices that yield to the consumer's loop (a mechanism; shortens each stall, not the
   total CPU; memory unchanged).
3. Decoding off the consumer's main thread (`worker_threads`; the value then crosses to the main
   thread again by structured clone — its own cost, unmeasured).

Owner: isolate-host pool / codec. Trigger: the user's answer, or a consumer reporting starved
deadlines with host functions.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
