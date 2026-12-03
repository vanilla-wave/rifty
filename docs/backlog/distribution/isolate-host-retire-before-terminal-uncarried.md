---
area: distribution
status: draft
title: Isolate host — the retire-before-terminal frame order has no discriminating test
created: 2026-11-19
why: The worker sends `retire` before the last terminal frame so no call is placed on a worker above its watermark; a mutant that sends it after survives every test.
sources: [docs/adr/distribution/0563-run-runcode-in-a-pool-of-long-lived-worker-processes-each-hosting-many-isolates.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/src/pool.ts]
---

## Context

Finding (CLOSE of goal `isolate-host-worker-pool`, PR #412, 2026-11-19; cross-review round 4). `src/child/main.ts` `report()` sends
`retire` (call 0) before a call's terminal frame when the worker becomes idle above `RECYCLE_RSS_BYTES`, so the consumer marks
it retiring before the slot frees, however the bytes are split. A mutant sending `retire` after the terminal frame passes the whole
isolate-host suite: the consumer usually reads both frames in one chunk, and the 25 ms idle poll retires the worker shortly after.
What it would cost if broken: a call placed in that window lands on a worker already above its watermark (delay, or a rerun). Open:
a carrier that splits the two frames across reads (a large output flush before the terminal frame, measured), or a hostile-worker
test of the consumer's side only.

2026-12-03 (PR #524, ADR-0563 Corrections 2026-12-03): one path now has the opposite order, by decision. When the worker's last
isolate ended and its own RSS reads over the line with no arriving request to explain it, `report()` sends the terminal frame and
`gone`, then re-reads for up to 100 ms (a disposed isolate may be freed late); only if still over the line then does it send
`retire` (freed in time, the worker stays): retire first would delay the run's result or `gone`. `tests/retire-after-dispose.test.ts` pins that order (`exit, gone, retire` after a run;
`memory, gone, retire` after a heap limit). Retire before the terminal frame stays the rule when the read is over the line by an
arriving request alone; that case is still uncarried.

## Challenge

challenge: 2026-11-19 — finding capture; no premise critic (README §Challenge)
