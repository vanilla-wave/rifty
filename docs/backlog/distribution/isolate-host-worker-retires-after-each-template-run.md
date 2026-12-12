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

- 2026-12-03 (PR #524): part of the retirements above may not be what stays. isolated-vm frees a disposed isolate on the pool
  thread that last held it, after `dispose()` returns, with no JS signal; a judgement read in between counts the run's heap and
  template copy. Inferred from one diagnostic CI run (linux-x64, run 47153596907; the worker logged its RSS at the judgement and
  re-read it; one sandbox, 40 docx + exceljs runs): retired at own 277, 268, 288 MiB on its 3rd, 2nd and 23rd run, 96–119 over the
  run before; reads 66–75 MiB lower 2.9–5.8 ms after a judgement; one worker held 190–192 from run ~10 to ~25 (one worker, one run).
  Now a read over the line right after the worker's last isolate ended (its run, or its heap limit) is re-read for up to 100 ms:
  a guess, not a measured bound (no free later than 5.8 ms seen, linux-x64 CI, one run; a later one retires as before, now after
  the run's `gone`: ADR-0563 Corrections 2026-12-03). Not re-measured with it: xlsx alone over 80–130 runs (the
  review's «RSS up to 328» is own 244, under the line: those retirements may be this one), 8 at once (four isolates of a worker
  live: own RSS there is not a plateau of one).
- Open options for the free, not started: a completion signal from isolated-vm (`IsolateDisposeWait::Join` exists natively, not
  exposed: a patch to or an upstream change in isolated-vm); detaching the template copy's backing store in the guest before
  dispose (unverified: V8 would free it at once, taking ~84 MiB out of the window; the heap left stays timed; touches the guest
  contract, `isolate-guest/src/guest/entry.ts`).

- 2026-12-09 (PR #744, Node's young generation per isolate: 16 MiB semi-spaces; main `0295d0daa` interleaved in one lock hold,
  load 9–17): 80 xlsx on one worker: main 2 workers in 4 of 4 series (the second from run 50–56), the head 3 in 4 of 4 (from 28–36
  and 56–65); 120 empty / pdf: one worker on both (RSS after a run up to 240–247 / 320–327 main, 257–260 / 327–337 head);
  `retire-count.mjs` 8 pdf at once: retire frames 10, 9 (main) / 8, 11 (head) of 16, own RSS at the frame 259–327 / 339–360;
  20 rounds of 4 allocating `runCode`s: 1 new worker on main, 2–4 on the head. One more renewal per ~25–40 heavy runs, kept by
  the manager (ADR-0557 Corrections 2026-12-09; 8 MiB semi-spaces declined: retirements as main, 12 of 51 reports lost again).

Not measured: where what stays lives (allocator retention or live memory), and whether it returns; other artifacts; macOS.

## Question

Owner: distribution (isolate host). What to do about one or two new workers per round of 8 (what stays in a worker is not known: Not
measured). Trigger: a consumer whose template runs come in bursts of four or more (at exactly four not measured). Not to be tuned without the
memory side measured (manager, 2026-12-01).

2026-12-01 (PR #516; linux-x64, Node v24.16.0): the row `sandbox-template-layer.test.ts` «a worker that ran over a template is not retired for holding it» is red now
and then: CI of PR #516's `7ae85c29b` (4 workers, expected at most 1), of main's `b179fc52a` (2), locally 1 of 3 runs of its file on main `004c01d4a` on four CPUs and
once in a full isolate suite on PR #516. Alone it is green 8 of 8 on both. The worker's `VmRSS` after each of 12 runs of that row's program over the template
(`require('docx'); require('exceljs')`), read 30 ms after the result, MB, first → last, in two rounds on all CPUs and on four: main 258–259 → 316–323; PR #516 (its guest 174 KB
larger) 257–260 → 317–322 on all CPUs, and on four 260 and 266, then a new worker from 248–249 (it took one more at that point in both rounds, where main took none in two); about +6 MB a run on
each, the template's bytes included. Cause: the isolate track's investigation, not this measurement.

## Challenge

challenge: 2026-12-01 — none yet (rewritten as the remainder of PR #517, numbers from its review and its reference)
