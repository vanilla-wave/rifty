---
area: distribution
status: draft
title: A sandbox state has no named upper bound (`maxFsBytes` takes any size); 2 GiB is the largest measured
created: 2026-11-29
why: `createSandbox({ maxFsBytes })` accepts any number and nothing refuses a state that cannot be carried, by name and up front; the ceiling is wherever memory or a frame ends, unmeasured above 2 GiB.
sources: [ADR-0563, ADR-0568, PR-489-external-review, PR-504-external-review]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/src/pool.ts, packages/isolate-host/src/sandbox.ts]
---

## Context

Found by the outside review of PR #489 (2026-11-29): a state past ~384 MiB raw lost its worker
(`ERR_ISOLATE_HOST_WORKER_LOST`, exit code 1; base64 in one line past V8's
`buffer.constants.MAX_STRING_LENGTH` 536 870 888). **That cause is gone** (PR #504: the state crosses as
raw bytes before its line; no string holds it), so this item's old premise is false:

- a state of 400 MiB reaches its worker whole and is refused for what it is (`pool-stdin-faults.test.ts` «a state past what
  one string can hold»; on main it was lost and rerun);
- through the public API 410, 512, 768, 1 024, 1 536 and 2 048 MiB run, exit 0, 0 reruns (6.6 s … 79 s, linux-x64,
  27 GB; raw: `reference/isolate-host-byte-frame/runs/state-size.txt`); the review's 410 MiB on main ended LOST after one rerun.

What remains: no refusal was found up to 2 GiB, so there is no bound to name. `maxFsBytes` has no upper limit and a
request's `args` (or a `runCode`'s `code`) still cross inside one line, bounded by V8's string limit on the consumer's
side too (not tried since).

Not measured: above 2 GiB; 4 large states at once (4 × 380 MiB lost the shared worker on main, reruns succeeded);
macOS; what the consumer's own memory costs at these sizes beyond the README's 5 × S (an upper bound measured to 56 MB).

Related: `distribution/isolate-host-binary-request-frame` (done: PR #504).

Owner: distribution (isolate host). Trigger: a consumer with a state past ~1 GiB, or `maxFsBytes` becoming a number a service sizes for.

## Question

Should `maxFsBytes` (or the state's budget) have a named upper bound, refused at `createSandbox` (`ERR_OUT_OF_RANGE`),
and at what number: the largest that runs, with the memory it needs, is measured to 2 GiB?

## Challenge

challenge: 2026-11-29 — none yet (factual capture)
challenge: 2026-12-01 — re-measured on the byte frame (PR #504 review, F3): the old ceiling is gone
