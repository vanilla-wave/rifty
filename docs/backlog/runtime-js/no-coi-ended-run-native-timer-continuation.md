---
area: runtime-js
status: draft
title: On no-COI a native host timer (`AbortSignal.timeout`) armed by a `node` run that has ended still fires, and the run's code continues inside a later run
created: 2026-12-09
why: no-COI runs `node` programs one after another in one shared realm; rifty's own timers stop with their process, a native one does not, so an ended program's continuation runs and prints into the next program's output, where Node's process is gone
sources: [docs/backlog/runtime-js/no-coi-toolchain-run-builtin-state-leak.md, docs/adr/runtime-js/0594-an-import-job-holds-the-event-loop-only-through-its-host-work-a-drained-loop-ends-an-unsettled-es-module-entry-as-node.md]
code: [packages/workbench/src/workers/no-coi-project-command.ts]
---

## Context

Seen 2026-12-09 on branch `t3/esm-unsettled-tla-exit` (no-COI SDK, `tests/no-coi/node-file-parity.spec.ts`
narrowed locally to the `tla-*` rows, consecutive `project.run` calls in one held toolchain Worker):
run N `node main.mjs` = `await new Promise((r) => { AbortSignal.timeout(200).onabort = r; }); console.log('after');`
ended as Node (unsettled-await warning, 13); about 200 ms later run N+1 (`tla-fs-read-stream`) printed
`data` then `after` — run N's continuation, written to run N+1's stdout (Node: `data` only). One
run of two; the next two runs were ordered so that nothing came late.

The same program with a rifty `setTimeout(r, 200).unref()` (row `tla-unref-timer`, witness file) leaves
nothing behind across 3 runs: rifty's timers are refused once their process ends; the native
`AbortSignal.timeout` timer is not rifty's. Before ADR-0594 the ES module's import job held the run
until the timer fired, so the continuation ran inside run N (a false success, exit 0).

Not reproduced: a CommonJS run N whose callback on a native timer runs after its end (same mechanism
expected, not measured). Related class: `no-coi-toolchain-run-builtin-state-leak` (module state shared
between runs).

Dedup: no item names a native timer of an ended no-COI run (grep `no-coi` × `timer`/`after exit`).

## Question

Which native host timers and events can a program arm that outlive its run in the shared realm
(`AbortSignal.timeout`, others?), and what ends them with their process as Node's exit does? RED
first: two consecutive no-COI runs, run 1 arming `AbortSignal.timeout` and ending, run 2 printing.
