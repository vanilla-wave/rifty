---
area: distribution
status: draft
title: "A no-COI command's late tick — one an 'exit' listener queues after a guest deleted or cleared `process._exiting` — runs after the command ended"
created: 2026-11-29
why: "Since PR #486 the SDK queues no tick once `_exiting` is set, as Node (the crash rows below are gone); a guest that deletes or clears the flag lets the tick queue, as in Node, but it runs after the command ended — its output is lost where Node prints it, and what an uncaught throw there does is not measured."
sources: ["PR #491 outside review rounds 2 and 3 (manager-relayed, 2026-11-29)", docs/backlog/runtime-js/next-tick-order-as-node.md, docs/backlog/runtime-js/reference/next-tick-order/README.md]
code: [packages/workbench/src/workers/no-coi-project-command.ts, packages/workbench/src/workers/no-coi-toolchain-worker.ts, packages/rifty/src/sandbox-project.ts]
---

## Context

PR #486 round 4 (2026-11-29, this branch after merging `main` `784e4398c`, Chromium, `sdk-probe.spec.ts`
`NT_N=5`, load 4–24): every program in the table below now ends `exit`, `exited`, exit 0, worker
retained (5/5 each) — Node's; the controls read as before (`exit-listener-microtask-*`: the job dropped,
`distribution/no-coi-exit-microtask-dropped`; `exit-listener-sync-write`: `before,sync`). The node-file row
`next-tick-tick-in-exit-listener` is pinned `node` on every host. What remains: `delete process._exiting`
then a tick in an `'exit'` listener (`tests/browser-unit/fixtures/process-lifecycle-cases.ts`
`exiting-deleted-tick`) — Node `L|exit 0 undefined`, `L|tick`, exit 0; the SDK (and `main` `784e4398c`)
`L|exit 0 undefined` only, exit 0 — a declared row in `tests/no-coi/no-coi-process-exit-status.spec.ts`.
History (before PR #486):

Reproducers (`docs/backlog/runtime-js/reference/next-tick-order/programs/`), each `node <file>` through
`sandbox.project({ root }).run(…)` on the no-COI SDK (`sdk-probe.spec.ts`, which records the
completion's `status`, `exitCode`, `worker` and `error`; Chromium 148, PR #491 head `2123177c0`,
load 3–4), against Node v24.16.0 (`node-oracle.sh`, 100/100 or 300/300 each: `exit`, exit 0):

| the tick queued in the `'exit'` listener does | SDK completion (5/5 each) |
|---|---|
| `throw new Error('boom-in-tick')` (`tick-in-exit-listener-throw.cjs`) | stdout `exit`, `failed`, `exitCode: null`, `worker: replaced`, `error` `WORKER_CRASHED: Worker crashed: Uncaught Error: boom-in-tick` |
| `fs.statSync('.')` (`tick-in-exit-listener-fs.cjs`) | the same, `… Uncaught Error: ENOENT: no such file or directory, stat '.'` (node-file carrier: stdout, stderr empty, `exitCode: null`) |
| `fs.appendFileSync('witness.txt', …)` (`tick-in-exit-listener-write.cjs`) | the same, `… ENOENT: no such file or directory, open 'witness.txt'`; `witness.txt` `before` |
| `fs.statSync('/')` (`tick-in-exit-listener-abs.cjs`) | `exit`, `exited`, 0, `worker: retained` |
| the relative stat inside `try/catch` logging `ERR` (`tick-in-exit-listener-trycatch.cjs`) | `exit`, `exited`, 0 |
| nothing with fs (`tick-in-exit-listener.cjs`) | `exit`, `exited`, 0 |
| control: a promise job (not a tick) queued in the listener throws (`exit-listener-microtask-throw.cjs`; Node: `exit,mt`, exit 1) | `exit`, `exited`, 0 — the job is dropped (`distribution/no-coi-exit-microtask-dropped`) |
| control: a promise job queued in the listener stats `.` (`exit-listener-microtask-stat.cjs`; Node: `exit,mt,stat-ok`) | `exit`, `exited`, 0 |

So the trigger is any uncaught throw in the late tick; fs matters only because a relative path throws
there and an absolute one does not — consistent with the command's cwd being gone, not proof of it.
The tick's own output never shows (none of its `log`s print). The review saw the same `error` text
(2/2, 3/3 each).

Other hosts on the same tick (`runtime-js/next-tick-order-as-node` row 19): in-process `node -e` and the
COI Workbench run it and cut it off about 1 ms in (a plain `throw` there: `node -e` exit 0 5/5;
Workbench exit 0 3–4 of 5, else `Uncaught Error: boom-in-tick`, exit 1); the isolate runs it to the
end (`stat-ok`; the throw: exit 0).

Pinned: node-file row `next-tick-tick-in-exit-listener` (no-COI pin `exitCode: null`; it does not tell
this failure from another one without an exit code), owner `runtime-js/next-tick-order-as-node`.

Dedup (2026-11-29): `distribution/no-coi-command-unhandled-rejection-exit` settles no-COI terminals
reached by a no-listener throw, an eval fatal or `exit()` beside a live handle (realm replaced,
`WORKER_CRASHED`); here the guest's own run ends cleanly and the crash comes from work that runs after
it. `runtime-js/process-exiting-flag` (`process._exiting` absent) is the flag Node's rule rests on.
No other match in titles / `code:` / traps / declined concepts.

## Question

What still runs in the no-COI realm after a command's teardown, why, and why an uncaught throw there
takes the toolchain Worker down instead of failing in the guest? Node never runs this tick at all.
Owner: distribution (no-COI command lifecycle). Not verified: an absolute-path write in the late
tick; Chromium 108.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
