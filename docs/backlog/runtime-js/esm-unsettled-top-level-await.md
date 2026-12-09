---
area: runtime-js
status: draft
title: A top-level await or import() that never settles keeps the run alive where Node exits
created: 2026-12-07
why: Node ends a run whose only pending work is an unsettled top-level await (warning + exit 13, or `process.exitCode`) or an unsettled `import()` from CommonJS (exit 0); rifty's loader holds the event loop for the whole import job, so the isolate ends only at `timeoutMs` and the COI Workbench's `node` does not end
sources: [packages/isolate-host/tests/esm-files-rows.ts, docs/public/compat/isolate-host.md, docs/public/compat/modules.md]
code: [packages/runtime-js/src/module-loader/loader.ts, packages/runtime-js/src/module-loader/esm-job-evaluation.ts, packages/runtime-js/src/internal/event-loop-keepalive.ts]
---

## Context

Node v24.16.0, live, `node main.mjs` (20 plain + 20 beside a busy loop, one answer each):

- entry `console.log('a'); await new Promise(() => {}); <write a file>` → stdout `a`, stderr
  `Warning: Detected unsettled top-level await at file:///…/main.mjs:1` + source + caret, exit 13, no file;
  with `process.exitCode = 2` set first → exit 2, no warning;
- the same await in a dependency (`import './d.mjs'`) → the warning names `d.mjs`, exit 13;
- CommonJS entry `import('./d.mjs').then(<write>); console.log('sync end')`, `d.mjs` never settles → exit 0, no file.

rifty:

- isolate (`sandbox.exec`, 2026-12-07): each shape ends at `timeoutMs` — `exitCode: null`,
  `termination: 'timeout'`, the same stdout, no file, stderr empty. Pinned rows
  `packages/isolate-host/tests/esm-files-rows.ts` (four, owner this item).
- isolate, false success (PR #664 review round 2): the entry awaits `setTimeout(r, 200).unref()` →
  the loader's hold keeps the loop, the unref'd timer fires, the rest runs and writes `out/after.txt`,
  exit 0 (Node: warning, exit 13, no file): the program runs on and exits 0 where Node stops with 13.
  Pinned row (it states today's guest outcome, so the lifecycle change turns it red). Same outcome,
  measured (round 3): `AbortSignal.timeout(100)`, `timers/promises` `setTimeout(100, null, { ref: false })`,
  an unref'd `setInterval` + `events.once`. An `'exit'` listener Node runs with 13 does not run here. A TLA only a
  `'beforeExit'` listener would settle ends at `timeoutMs` (`'beforeExit'` never emitted, process.md);
  Node runs the listener and goes on.
- COI Workbench (browser-unit, throwaway spec over `tests/browser-unit/fixtures.ts`, 2026-12-07): the
  entry shape's `node main.mjs` had not ended after 300 s — no bound; the shell waits until the user
  stops it. no-COI: same loader and drain by source, not measured.

Mechanism: the loader takes a keepalive hold for the whole import job — `loader.ts` `import` and
`nodeMainImports` (`keepaliveRef()` until the job settles), `esm-job-evaluation.ts` `dynamicImport` —
and every host awaits the entry before its drain, so an unsettled evaluation is pending work forever.

Compat ❌: modules.md and isolate-host.md "Top-level await that never settles".

## Next

Owner runtime-js, every host. Next step (the manager's option (1), 2026-12-07): Node's rule — the
import job holds the loop only through the work it starts, not its own promise; when the drain ends
with the entry's evaluation unsettled: warning + exit 13 (or `process.exitCode`), a CommonJS entry's
unsettled `import()` ends with its status. The pinned rows then move to Node; a browser-unit row
replaces the throwaway measurement. Trigger: a program or agent run hanging on such an await.
