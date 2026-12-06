---
area: runtime-js
status: draft
title: "`node -e` with a non-string `stack` on the thrown error prints Node's report"
created: 2026-11-22
why: `e.stack = 42; throw e` in `-e` prints rifty's own source (loader.ts projection)
sources: [PR-421-external-review-round-1]
code: [packages/runtime-js/src/module-loader/loader.ts, packages/runtime-js/src/builtins/fatal-report.ts]
---

## Context

`projectNodeEvalError` reads `stack` as a string. Found by the PR #421 external review (round 1, Node v24.16.0), not in the corpus of
ADR-0571; not reproduced by this capture beyond the reviewer's run.

Same seam, internal review round 2 (PR #421, probe H4, isolate `-e` rows): an
error whose `stack` getter throws reports the getter's own error instead of the
program's — `projectNodeEvalError` reads `stack` before the fatal formatter
(which prints Node's `name: message` + `--trace-uncaught` hint for it, row
`error-throwing-stack-getter` on `node <file>`). Closed in PR #425: with the
isolate's report installed the projection reads `stack` guarded and leaves
such an error to the report (row equals Node in the isolate). Open: a
non-string `stack` (`e.stack = 42`) on the `-e` path; the number of reads: an
own `stack` getter runs 3 times in the isolate before the report prints, 4 in
Node (PR #425 Final probe, a required file and a top-level `-e` throw).
Browser hosts since PR #425 (the projection reads `stack` once and no longer
throws a later read's error): an `-e` error whose getter throws on its second
read prints `node: getter` (no-COI) / `Error: getter` with kernel frames (COI);
main threw it inside the projection; Node `Error: original` + hint (row
`eval-stack-getter-second-read`). Non-string `stack` in the isolate (2026-11-23,
`e.stack = 42; throw e` in `-e` or a required file): `TypeError:
(ownStack ?? error.nameerror.message).split is not a function`, Node `[Error:
x\n    42]`.
Owner: runtime-js (eval projection, fatal report). Trigger: a guest whose
`stack` getter has effects or is not a string, or the next change to the
projection.

Review discovery (PR #516 round 6, 2026-12-06; pre-existing, run on `exec` against Node v24.16.0): the fatal
report reads fewer of the thrown value's getters than Node's, so their guest code does not run there: a non-Error
with a `stack` getter (top level, timer or tick: Node reads it twice, rifty never), an Error's `name` or `cause`
getter; each one that sets `process.exitCode` changes the status (Node 6 / 4 / 8, rifty 1).

## Challenge

challenge: 2026-11-22 — finding capture; no premise critic (README §Challenge)
