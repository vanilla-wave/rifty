---
area: distribution
status: draft
title: An `exec` with ≥ ~90 MiB of `args` near its `memoryLimitMb` loses its worker more often since the byte request frame
created: 2026-12-01
why: The state is no longer base64 in the run's line; the same `exec` at 120 MiB of `args` and limit 200 ends its worker (it and its neighbour rerun, the exec ends `memory`) in most runs where `main` did in few.
sources: [ADR-0563, PR-504-external-review]
code: [packages/isolate-host/src/protocol.ts, packages/isolate-host/src/child/main.ts]
---

## Context

Outside review of PR #504, round 2 (R1). Reproduction (linux-x64, Node v24.16.0; `reference/isolate-host-byte-frame/r1probe.mjs`):
a `runCode` neighbour at `memoryLimitMb` 16 (sleeping), then `sandbox.exec('a.js', { args: ['y'.repeat(120 << 20)], memoryLimitMb: 200 })`
over a 30 MiB state; per round: did a worker get lost, how did the `exec` end. Ceiling of the worker: 256 + 3 × (16 + 200) = 904 MiB.

| args / limit | `main` | PR #504 head | source |
|---|---|---|---|
| 120 / 200 | 1 of 8 (all exit 0) | 5 of 8 (both calls rerun, `memory`) | review, round 2 |
| 120 / 200 | 1 of 10 | 9 of 10; peak RSS 815 → 926–943 MiB | review, round 2 (Claude Opus) |
| 120 / 200 | 0 of 16 | 15 of 16 (14 `memory`) | here, 2026-12-01, load 8.5 (`runs/r1.txt`) |
| 90 / 150 | 1 of 8 (`SANDBOX_CAPTURE` 8 of 8) | 2 of 8 (`memory`) / here 1 of 8 | review / here |
| 120 / 256, neighbour holding 310 MiB | 1 of 10 | 8 of 10 | review, round 2 |
| 60 / 80 | equal | equal | review, round 2 |
| 60 / 1500, 30–120 | 0 | 0 | `f1grid.mjs`, PR #504 |

Opposite sign: with a state ≫ `args` the head's peak is 100–270 MiB lower. Real Node refuses one argv above 128 KiB (`MAX_ARG_STRLEN`).

Why: not proven. The review's guess: on `main` the base64 decode of the state triggered a GC of the line's string; on the head
the state is not a string, so the line's garbage (its pieces, join, decoded text — a multiple of the line, README §API Q) waits.
One bounded look in this PR (a candidate that drops the line's pieces before they are decoded): 3 of 8 and 8 of 8 rounds lost, against
7 of 8 and 8 of 8 without it: not it. No retention that a line or two drop was found.

Not a correctness gap: every call ends in a named outcome; the harm is a rerun (side effects twice, time) and a spurious `memory`.

Owner: distribution (isolate host). Trigger: a consumer passing ≥ ~90 MiB of `args`, or `memoryLimitMb` sized close to a call's need.

## Challenge

challenge: 2026-12-01 — none yet (factual capture; the fresh final check of the write-up was not run, no new sessions by the user's word)
