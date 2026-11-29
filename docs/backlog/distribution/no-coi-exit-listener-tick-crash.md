---
area: distribution
status: draft
title: A no-COI command whose `'exit'` listener queues a tick that touches fs fails without an exit code
created: 2026-11-29
why: "Node drops a tick queued in an `'exit'` listener (`nextTick` is a no-op while `process._exiting`); the no-COI SDK runs it after the command's teardown, where fs sees `ENOENT` for `.`, the toolchain Worker crashes and is replaced (the review's crash text), and the command ends `status: failed`, `exitCode: null` — ordinary guest code ends a command without an exit code, worse than an order difference"
sources: ["PR #491 outside review round 2 (manager-relayed, 2026-11-29)", docs/backlog/runtime-js/next-tick-order-as-node.md, docs/backlog/runtime-js/reference/next-tick-order/README.md]
code: [packages/workbench/src/workers/no-coi-project-command.ts, packages/workbench/src/workers/no-coi-toolchain-worker.ts, packages/rifty/src/sandbox-project.ts]
---

## Context

Reproducers (`docs/backlog/runtime-js/reference/next-tick-order/programs/`), each `node <file>` through
`sandbox.project({ root }).run(…)` on the no-COI SDK (`sdk-probe.spec.ts`; Chromium 148, main
`b8008af5d` + PR #491), against Node v24.16.0 (`node-oracle.sh`, 300/300 each):

| the tick queued in the `'exit'` listener does | SDK | Node |
|---|---|---|
| `fs.statSync('.')` (`tick-in-exit-listener-fs.cjs`) | stdout `exit`, `status: failed`, `exitCode: null`, stderr empty (5/5; node-file carrier: the same) | `exit`, exit 0 |
| `fs.appendFileSync('witness.txt', …)` (`tick-in-exit-listener-write.cjs`) | the same, `witness.txt` `before` (5/5) | `exit`, exit 0, `before` |
| nothing with fs | `exit`, exit 0 | `exit`, exit 0 |

The review saw the crash text: `Worker crashed: Uncaught Error: ENOENT … stat '.'` (`open 'witness.txt'` for
the write), the worker replaced (2/2, 5/5); not seen here (the completion's stderr is empty). Read with it: the
tick runs after the command's teardown (the cwd is already gone) and its output is dropped; only the
failure shows it. Other hosts run the tick and keep the command's status (in-process `node -e`:
`exit,tick-in-exit`, no `stat-ok`, stderr empty, exit 0;
isolate: `exit,tick-in-exit,stat-ok`; Workbench: `exit,tick-in-exit`, exit 0).

Pinned: node-file row `next-tick-tick-in-exit-listener` (no-COI pin `exitCode: null`), owner
`runtime-js/next-tick-order-as-node` (its row 19).

Dedup (2026-11-29): `distribution/no-coi-command-unhandled-rejection-exit` settles no-COI terminals
reached by a no-listener throw, an eval fatal or `exit()` beside a live handle (realm replaced,
`WORKER_CRASHED`); here the guest ends cleanly and the crash comes from work rifty runs after the
command ended. `runtime-js/process-exiting-flag` (`process._exiting` absent) is the flag Node's rule
rests on. No other match in titles / `code:` / traps / declined concepts.

## Question

What still runs in the no-COI realm after a command's teardown, why, and why an fs call there takes
the toolchain Worker down instead of failing in the guest? Node never runs this tick at all. Owner:
distribution (no-COI command lifecycle).

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
