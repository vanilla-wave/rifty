---
area: runtime-js
status: draft
title: "The pinned row captured-rejection-push-replaced prints an empty line now and then under load"
created: 2026-12-01
why: the row's program prints at 20 ms what an unhandledRejection listener collected; the isolate delivers that event late by design, so a loaded run can print first and red a suite no change touched
sources: ["PR #515 review round 2", docs/backlog/runtime-js/node-eval-unhandled-rejection-timing.md]
code: [packages/isolate-host/tests/node-events-suite.ts, packages/isolate-host/tests/node-events-rows.test.ts]
---

## Context

`DECLARED_ROWS['captured-rejection-push-replaced']` on the isolate, pinned `unhandled guest push\n` (Node
`error r\n`). Empty line instead, PR #515's reviewer, 2026-12-01, 300 runs a cell, under the machine lock:

| concurrent runs | main | #515 (`5b4a04c8a`) |
|---|---|---|
| 1 | 0 | 0 |
| 4 | 1 | 1 |
| 8 | 0 | 0 |
| 16 | 2 | 0 |
| sum of 1200 | 3 | 1 |

The author: 0 of 300 alone; 1 of 3 pooled `vitest run --changed` runs (`expected { stdout: '\n', exitCode: 0 }`).

Cause, inferred, not instrumented: the program's `setTimeout(() => console.log(out.join('; ')), 20)` runs before
the `unhandledRejection` the isolate delivers about 10 ms late (`node-eval-unhandled-rejection-timing`).

## Question

Wait for the event in the row's program, or close it with the owner of the late delivery? The pin is not moved.

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
