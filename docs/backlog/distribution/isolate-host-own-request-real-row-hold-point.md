---
area: distribution
status: draft
title: Isolate host — no real-reading row proves a call's own whole state or body-less line counts against its own ceiling
created: 2026-12-06
why: Two admission mutants survive every blocking row (PR #576 cross-review); a supplied-reading row could red both, but AGENTS.md §Fidelity needs a real row first, and none fits in the gate without a product hold point.
sources: [ADR-0563, PR-576, AGENTS.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/src/protocol.ts, packages/isolate-host/tests/pool-admission.test.ts]
---

## Context

ADR-0563 §5: a call pays for its own request (line, state), never as the base its ceiling counts
from. Two mutants of that, each green on all 15 `pool-admission` rows at PR #576's head:

- (a) `src/child/main.ts`, idle → busy: `busyBaseBytes = Math.max(RECYCLE_RSS_BYTES, leftBytes + (stateBytes?.byteLength ?? 0))` —
  a sandbox run's state forgiven as base.
- (b) `src/protocol.ts` `RequestReader`: `if (body !== undefined) this.pendingBytes = 0` — a
  body-less line's bytes stay pending (left out of every read) once whole.

Covered: base read at join, idle sample counting pending, `pendingBytes` never reset (own-request
and template rows). Removed in PR #576: «a fresh worker is lost when a call's own state alone passes
that call's ceiling» — a state over its call's ceiling also passes its isolate heap, so its verdict
raced the restore's refusal.

Why no real row today:
- (a) the state is restored into the isolate (its files count in `memoryLimitMb`), so S ≲ L. A
  real row must hold the worker's RSS between the ceiling (256 + 3 L) and the mutant's (left + S +
  3 L): a window of ≈ left + S − 256 MiB. At a test's budget (L < 256 MiB) it is under `left`
  (≈ 70 MiB), inside the reading's noise (parse garbage, the isolate); a wide window needs a worker
  at 2.5 GB and more.
- (b) the parse leaves ≈ 3× the line as garbage (README §API Q), resident until a GC no event
  marks: it masks the line's own bytes the mutant leaves out.

## Question

Which product change gives a hold point, if any is worth it: (a) a synchronous sample as a call
joins, before its restore (a state over its call's ceiling then loses the worker at join, no race);
(b) a count of a whole line's retained bytes the samples add back, or a GC after a large line's
parse. Then a real row per mutant, and supplied rows (`fixtures/os-rss`) beside them.

## Challenge

challenge: 2026-12-06 — none yet (factual capture, ADR-0563 §5)
