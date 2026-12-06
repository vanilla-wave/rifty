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
read every turn: `node scripts/measure-edges.mjs`, row S): 886–962 MiB in the runs that cross the
ceiling, S 438–514 MiB, the most of 10 runs 501–513 MiB (author and reviewers, several runs). About
half the runs end on the isolate heap limit first (~260 MiB, no crossing); in one process the two
endings alternate.

Earlier numbers read RSS by sampling `ps` and missed the peak: 216 MiB (ADR-0563 Corrections
2026-11-29, wasm growing 10 MiB per ms) and 661–808 MiB at 448 (ADR-0557 §3, macOS arm64).

Not proven the worst: one allocation shape. Same VmHWM logic with the watchdog interval mutated
(PR #598 review rounds 2–3, load 20–30), S of single crossings / the most of 10 runs:

| interval | single crossings, MiB | most of 10 |
|---|---|---|
| 25 ms (shipped) | 438–513 | 507, 513 |
| 250 ms | 501–644 | 610, 643, 644 |
| 1000 ms | 643–644 | 643, 644 |

644 MiB past 448 reads a 1092 MiB peak, the plateau at 1000 ms: likely isolated-vm's own fatal-OOM
for this shape (VmHWM may read a dying worker low, never high). A shape growing
outside the isolate heap (wasm, `ArrayBuffer`) has no such cap. A 250 ms mutant leaves `limits` and
`pool-faults` green; the nightly S row reds a slower sample only when the most of 10 is past 600.

Today an operator must assume per worker 256 + H + 3 × (A + R) + Q + S with S about 500 MiB for
this shape and no proven upper bound. Watched: nightly `isolate-host-edges` (red past ±100 MiB);
a nightly red is filed by flake-sentry (signature `nightly:job:isolate-host-edges`, `tools/ci/src/sentry.mjs`).

## Question

For the isolate-host owner: does S stay an approximate, watched edge, or does the README promise a
hard bound — and if hard, at what number? (Candidate carriers are not chosen here: an OS limit on
the worker, a faster sample, or none.)
