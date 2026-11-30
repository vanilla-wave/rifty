---
area: runtime-js
status: draft
title: A child's end differs from Node's: a same-realm child's stdin hold and codes, a missing command, kill, and 'close' before stdout 'end' on the SDK
created: 2026-11-30
why: the same-realm route (every command but `node` on the browser hosts, every child in-process) gives a child's parent a wrong exit code, no 'error' and no signal, so code that checks how a child ended takes the wrong branch
sources: [docs/backlog/runtime-js/stream-core-consumer-guard-rows.md, docs/backlog/runtime-js/same-realm-child-async-throw-ownership.md]
code: [packages/runtime-js/src/builtins/child_process-exec.ts, packages/runtime-js/src/builtins/child_process.ts]
---

## Context

Found by unit 8b's consumer rows (program `packages/isolate-host/tests/fixtures/streams-scenario/g-child-stdio.cjs`),
against live Node v24.16.0, main `d57f31f18`. Split from `same-realm-child-async-throw-ownership`,
which owns a throw out of a child's callback.

| case | host | Node | rifty |
|---|---|---|---|
| `process.stdin.on('end', () => { process.exitCode = 3 })`, parent's `child.stdin.end()` | in-process | `exit 3` | `exit 0`: the stdin listener does not hold the child |
| `process.exit(3)` in that listener | in-process | `exit 3` | `RIFTY_PROCESS_EXIT` thrown out of the parent's `end()` |
| `exec` of a failing child | in-process | `code=2 killed=false` | `code=null killed=null` |
| `spawn('no-such-command')` | Workbench, SDK (`child_process.ts` same-realm route) | `error ENOENT`, stdout `'close'`, `close -2` | `close 127`, no `'error'`, no stdout `'close'` |
| `spawn('node', …)`: a reader of `child.stdout` finishing (`'end'`, the pipeline callback, a readline `'close'`) | SDK (no-COI child) | before `'close'` of the child | after `'close'` (the row has ended: `late:` keys) |
| `spawn('kill', ['-USR2', String(process.pid)])` | Workbench, SDK | `close 0`, `SIGUSR2` delivered | `close 1`, no signal |

Rows on the browser hosts only where a command other than `node` takes this route; in-process these
programs are not run (the drain cap: `consumer-guards.test.ts`), so the in-process column is the
probe's, not a pin. Fault: `provenance-lie` (a wrong exit code is success-shaped).

Dedup: `same-realm-child-async-throw-ownership` (throws), `same-realm-child-process-object-shape`
(members), `child-stdin-destroy-no-eof` (stdin destroy), `child-process-spawn-event` (`'spawn'`).

## Next

Owner runtime-js (same-realm child lifecycle). RED first: the 8b rows.
