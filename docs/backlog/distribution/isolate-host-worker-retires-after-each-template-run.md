---
area: distribution
status: draft
title: At 8 template runs at once a worker retires after two of three rounds of four
created: 2026-11-29
why: After four sandbox `exec`s at once over the four-library template a worker retires in 21 of 32 rounds of four (24 of 32 in the review), 1–28 MiB over the 256 MiB line, so one or both workers of each round of 8 are new (spawn, the template again, a cold compile): ~865–985 ms there against ~515–570 on a kept one.
sources: [docs/backlog/distribution/reference/isolate-host-template-layer/README.md, docs/backlog/distribution/reference/isolate-host-exec-phases/README.md, ADR-0563, ADR-0572]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/src/protocol.ts, packages/isolate-host/src/pool.ts]
---

## Context

Alone it is closed by the template layer (ADR-0572, PR #517): a worker's RSS is judged after its last isolate is disposed and without
the templates it holds; 120 empty runs in a row took one worker, 120 pdf runs two, the second from run 103 (before: one worker a run). Left, linux-x64, WSL2, the
four libraries, Node 24.16.0 (2026-12-01):

- 8 pdf at once: the review of PR #517 counted 24 retirements and 0 pool idle-ends in 2 processes × 8 rounds, each at own RSS
  257–281 MiB (84 of template held beside it); a patch keeping two idle workers changed nothing (873 / 907 against 892 / 945 ms). Here
  (`reference/isolate-host-template-layer/retire-count.mjs`, 2 processes × 8 rounds, 2 × 8 × 2 = 32 rounds of four): 10 of 10 and 11 of 12 workers ended by a retire frame, 1 without one; own RSS
  258–284 MiB (read by the consumer as the frame arrived, 84 subtracted: not the value the worker judged).
- In a round the latencies fall in two groups (`runs/pair-2.jsonl`, grouped by latency: no worker per call in the record): three of the five
  kept rounds spawned one worker: 513–569 ms on the kept one, 865–908 on the new; two spawned both: all eight 930–984.
- xlsx alone: 2 workers over 80 runs in each series here (the second from run 9, 71 and 54 on PR #517's `dab5881b3`, 17 on `d99679ad6`); 4 workers over 130 runs, RSS up to 328 MiB, in the review. Whether
  it has a plateau below the line is open.

- 2026-12-03 (PR #524): part of the retirements above were not what stays. isolated-vm frees a disposed isolate on the pool
  thread that last held it, after `dispose()` returns; the judgement read in between ~85–100 MiB high (the run's heap and
  template copy). Logged in the worker on CI (linux-x64, run 47153596907, the retire frame and RSS at the judgement, one sandbox,
  40 docx + exceljs runs): retired at own 277, 268, 288 MiB on its 3rd, 2nd and 23rd run, each ~95 above the run before; between
  them own RSS sat at 164–192, a plateau of 190–192 from run ~10 to ~25; one retirement measured: own 271 at the judgement,
  205 5.8 ms later. Linux-arm64 (docker, two busy threads a core): freed 1–26 ms late in 27 of 140 disposals; plateau ~190–195 over 40 runs.
  Now a read over the line is re-read for up to 100 ms. Not re-measured with it: xlsx alone over 80–130 runs (the review's
  «RSS up to 328» is own 244, under the line: those retirements may be this one), 8 at once (four isolates of a worker
  live: own RSS there is not a plateau of one).

Not measured: where what stays lives (allocator retention or live memory), and whether it returns; other artifacts; macOS.

## Question

Owner: distribution (isolate host). What to do about one or two new workers per round of 8 (what stays in a worker is not known: Not
measured). Trigger: a consumer whose template runs come in bursts of four or more (at exactly four not measured). Not to be tuned without the
memory side measured (manager, 2026-12-01).

## Challenge

challenge: 2026-12-01 — none yet (rewritten as the remainder of PR #517, numbers from its review and its reference)
