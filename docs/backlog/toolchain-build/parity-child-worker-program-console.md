---
area: toolchain-build
status: draft
title: The parity runner's `child-worker` program launch installs no console, so a spawned child's `console.log` reaches the harness's stdout instead of its pipe
created: 2026-12-09
why: the harness re-runs the Workbench program lifecycle without the bootstrap's `installConsole`, so a case whose child prints with `console.log` compares an empty pipe; cases work around it with `process.stdout.write`, which hides the product path they claim to cover
sources: [packages/workbench/src/workers/node-entry-bootstrap.ts]
code: [tools/node-parity-runner/src/worker-env-kernel-worker.ts]
---

## Context

Found on branch `t3/esm-unsettled-tla-exit` (ADR-0594), 2026-12-09, `npx tsx tools/node-parity-runner/src/cli.ts <case>`:
a `child-worker` case spawning `node m.mjs` (`await 1; process.stdout.write('w\n'); console.log('x');`)
with piped stdio — Node: the parent reads `"w\nx\n"`; rifty: `"w\n"`, and `x` is printed on the
harness's own stdout. A CommonJS child (`console.log('sync end')`) the same. Same on main
`791a2b98a` (the files of `packages/` and `tools/node-parity-runner/src` checked out from it).

The Workbench bootstrap calls `installConsole({ stdout, stderr })` over the child's process
(`node-entry-bootstrap.ts`, ADR-0150); `worker-env-kernel-worker.ts` `runConfiguredNodeEntry` runs
the program path (`runNodeEntry` / `runNodeProgramLifecycle`) without it. Browser hosts route a
child's `console.log` to its pipe (node-file parity rows print with it). Harness defect, not product.

Dedup: no `toolchain-build` item names the harness console (grep `installConsole`, `console` over the area).

## Next

Owner toolchain-build (parity runner). Install the console as the bootstrap does on the program
launch; then `modules/esm-unsettled-tla-child` can print with `console.log`. RED first: a
`child-worker` case whose child prints with `console.log`.
