---
area: distribution
status: draft
title: Isolate host — unhandled rejections reach the guest one per task, microtasks drained in between
created: 2026-11-29
why: Node runs every pending unhandledRejection handler before draining microtasks; the isolate host drains them after each, so output order and an exitCode set across handlers differ (exit 0 where Node exits 1).
sources: [docs/public/compat/isolate-host.md, docs/backlog/runtime-js/node-eval-unhandled-rejection-timing.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-guest/src/guest/entry.ts, packages/isolate-guest/README.md]
---

## Context

Found by the outside review of PR #486 (round 1, finding 2); reproduced 2026-11-29, Node v24.16.0 `node -e` vs
`runCode` (linux-x64, branch `t3/isolate-exit-listener-rejection` @ `dae60e94d`; the review measured `main` the same):

- `process.on('unhandledRejection',r=>{console.log('UR',r.message);queueMicrotask(()=>console.log('mt',r.message))}); Promise.reject(new Error('a'));Promise.reject(new Error('b'))`
  → Node `UR a`, `UR b`, `mt a`, `mt b`; here `UR a`, `mt a`, `UR b`, `mt b`. Both exit 0.
- `process.on('unhandledRejection',r=>{if(r.message==='a')queueMicrotask(()=>process.exitCode=1);else process.exitCode=0}); Promise.reject(new Error('a'));Promise.reject(new Error('b'))`
  → Node 1, here 0. Same with the two rejections made in an `'exit'` listener at a natural exit (Node 1, branch 0; `main` 0 per the review).

Mechanism (source, isolated-vm 7.0.2): `IsolateEnvironment::TaskEpilogue` calls `ReportUnhandledRejection` once
per recorded promise, each its own task on the embedder; the embedder delivers each with
`rejection.applyIgnored` (`child/main.ts` `onUnhandledRejection`, the README embedder), so each is one isolate
task with its own microtask checkpoint (`entry.ts` `deliveries.rejection`). Node's `processPromiseRejections`
(`lib/internal/process/promises.js`, v24.16.0: `node:internal/process/promises:475` in its stack traces) loops
over its whole pending list before the tick queue runs microtasks again.

Open: where the batch boundary lives (the embedder collecting one epilogue's reports into one delivery, a
bridge contract change; or the guest) and whether the browser hosts' `unhandledrejection` path batches as Node.
Compat: `docs/public/compat/isolate-host.md` row "Unhandled rejection with other timers pending". Owner:
distribution (isolate host). Trigger: an embedder or consumer meeting the order, or the next change to the
rejection delivery contract.

Dedup 2026-11-29: no item on per-task delivery (searched «processPromiseRejections», «applyIgnored»,
«ReportUnhandledRejection», «batch»); neighbours `runtime-js/node-eval-unhandled-rejection-timing` (when the
fatal fires), `distribution/isolate-host-rejection-in-exit-listener-exits-0` (a rejection in an `'exit'` listener; its
PR #486 left this order), `distribution/isolate-host-unhandled-rejection-lost-to-gc`; no §Declined concepts row.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
