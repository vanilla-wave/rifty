---
area: distribution
status: draft
title: A worker's RSS overshoot S past its watchdog ceiling is about 500 MiB, measured, unbounded by design
created: 2026-12-06
why: An operator sizing a host adds S per worker; the documented S more than doubled (216 → about 500 MiB) once read by peak RSS, and nothing bounds it but one 25 ms sample.
sources: [ADR-0563, ADR-0557, PR-598]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/scripts/measure-edges.mjs]
---

## Context

S (README §API): what a guest allocates within one 25 ms RSS watchdog sample, past its worker's
ceiling 256 MiB + 3 × `memoryLimitMb`.

Measured 2026-12-06, linux-x64, Node v24.16.0, PR #598: `runCode('new Array(2 ** 28).fill(0)',
{ memoryLimitMb: 64 })` (ceiling 448 MiB), worker peak RSS by VmHWM (`/proc/<pid>/clear_refs` reset,
read every turn: `node scripts/measure-edges.mjs`, row S): 909–962 MiB in the runs that cross the
ceiling, S ≈ 460–514 MiB, the most of 10 runs 501–506 MiB (three separate runs: author, two reviewers).
About half the runs end on the isolate heap limit first (~260 MiB, no crossing).

Earlier numbers read RSS by sampling `ps` and missed the peak: 216 MiB (ADR-0563 Corrections
2026-11-29, wasm growing 10 MiB per ms) and 661–808 MiB at 448 (ADR-0557 §3, macOS arm64).

Not proven the worst: one allocation shape. S follows the sample interval up to isolated-vm's own
fatal-OOM, which caps this shape's peak near ~1.09 GiB (PR #598 review round 2, same VmHWM logic,
load ~25): watchdog every 25 ms → S ~490–509 MiB; 250 ms → 588–644; 1000 ms → 643–644. A shape
growing outside the isolate heap (wasm, `ArrayBuffer`) has no such cap: only the sample stops it.
No blocking row reds a slower sample (a 250 ms mutant leaves `limits` and `pool-faults` green); the
nightly S row does (644 is past its ±100 MiB).

Today an operator must assume per worker 256 + H + 3 × (A + R) + Q + S with S about 500 MiB for
this shape and no proven upper bound. Watched: nightly `isolate-host-edges` (red past ±100 MiB);
a nightly red reaches no agent yet (`nightly.yml` header).

## Question

For the isolate-host owner: does S stay an approximate, watched edge, or does the README promise a
hard bound — and if hard, at what number? (Candidate carriers are not chosen here: an OS limit on
the worker, a faster sample, or none.)
