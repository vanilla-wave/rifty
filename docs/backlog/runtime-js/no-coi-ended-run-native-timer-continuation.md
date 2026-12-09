---
area: runtime-js
status: draft
title: On no-COI a CommonJS callback on a native host timer (`AbortSignal.timeout`) armed by an ended `node` run still runs, printing and writing files inside a later run
created: 2026-12-09
why: no-COI runs `node` programs one after another in one shared realm; rifty's own timers stop with their process, a native one does not, so an ended program's callback prints into the next program's output and writes into its cwd, where Node's process is gone
sources: [docs/backlog/runtime-js/no-coi-toolchain-run-builtin-state-leak.md, docs/adr/runtime-js/0594-an-import-job-holds-the-event-loop-only-through-its-host-work-a-drained-loop-ends-an-unsettled-es-module-entry-as-node.md]
code: [packages/workbench/src/workers/no-coi-project-command.ts, packages/workbench/src/workers/no-coi-toolchain-owner.ts]
---

## Context

PR #735 review round 1 (2026-12-09), no-COI SDK, two consecutive `project.run` calls, the second
lasting 700 ms; 3 of 3 each:

- CommonJS run 1 `AbortSignal.timeout(200).onabort = () => { fs.writeFileSync('late.txt', 'x');
  console.log('after-cjs'); }`: Node exits 0 with no output, no file. `main` and the head: run 1 exits
  0, then `after-cjs` is printed in run 2's stdout and `late.txt` is written in run 2's cwd.
- The same with an ES module evaluation suspended on the timer (the entry's await, or an
  `import()`'s): on the head before ADR-0594 §7 its continuation ran inside run 2 the same way. §7
  retires the realm of a run that ends with an evaluation suspended (rows in
  `tests/no-coi/no-coi-shared-realm.spec.ts`).

Still open: the CommonJS case above (any native async callback — `AbortSignal.timeout`,
`Atomics.waitAsync` — outliving its run); a suspended evaluation resuming within the same command
after its `node` ended (later shell builtins of that line, the command's flush) before the realm
retires; `toolchain.runBin` (`no-coi-toolchain-owner.ts`) does not retire. Related class:
`no-coi-toolchain-run-builtin-state-leak` (module state shared between runs).

## Question

What ends an ended run's native host work with its process, as Node's exit does: a per-run
wrapper of the native timer sources (`AbortSignal.timeout` over rifty's unref'd timer, as Node's
`lib/internal/abort_controller.js`), or retiring the realm after any run that leaves native work
armed? RED first: the CommonJS pair above against live Node.
