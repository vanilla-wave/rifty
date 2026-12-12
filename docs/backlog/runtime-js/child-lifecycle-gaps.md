---
area: runtime-js
status: draft
title: A child's end differs from Node's: a same-realm child's stdin hold and codes, and kill
created: 2026-11-30
why: the same-realm route (every command but `node` on the browser hosts, every child in-process) gives a child's parent a wrong exit code, no 'error' and no signal, so code that checks how a child ended takes the wrong branch
sources: [docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md, docs/backlog/runtime-js/same-realm-child-async-throw-ownership.md]
code: [packages/runtime-js/src/builtins/child_process-exec.ts, packages/runtime-js/src/builtins/child_process.ts]
---

## Context

Found by unit 8b's consumer rows (program `packages/isolate-host/tests/fixtures/streams-scenario/g-child-stdio.cjs`),
against live Node v24.16.0, main `d57f31f18`. Split from `same-realm-child-async-throw-ownership`,
which owns a throw out of a child's callback.

Provenance: a row marked «8b» is `g-child-stdio`'s — Node's side 300 of 300 sequential and 300 of 300 at
16 in parallel, rifty's one outcome in 50 of 50 runs per host. «Probe» has no row: 3 of 3 runs on each side with the
same program, stdin `/dev/null`, rifty in-process (parity runner, seeded process), 2026-11-30.

| case | host | source | Node | rifty |
|---|---|---|---|---|
| `process.stdin.on('end', () => { process.exitCode = 3 })`, parent's `child.stdin.end()` at once | in-process | probe | `exit 3` | `exit 0`: the stdin listener does not hold the child |
| `process.exit(3)` in that listener, the parent's `child.stdin.end()` in a `'data'` handler of `child.stdout` | in-process | probe | `end()` returns, then `exit 3` | `exit 3` fires inside the parent's `end()`, then `__process.exit` reaches the parent as an uncaught exception |
| `exec` of a failing child | in-process | probe | `code=2 killed=false` | `code=null killed=null` |
| `spawn('no-such-command')` | Workbench, SDK (`child_process.ts` same-realm route) | 8b | `error ENOENT`, stdout `'close'`, `close -2` | fixed by ADR-0595 (parity `child_process/missing-command-error`): Node's shape on every host |
| `spawn('node', …)`: a reader of `child.stdout` finishing (`'end'`, the pipeline callback, a readline `'close'`) | SDK (no-COI child) | 8b | before `'close'` of the child | fixed by PR #729: `'close'` after each pipe's `'end'` and close on every route (parity `child_process/child-stdio-end`); 8b rows `setEncoding`, readline, missing cwd/command equal Node on both browser hosts (pins moved) |
| `spawn('no-such-command')` called from a `setImmediate` callback; `'end'`/`'close'` of each pipe logged | in-process | probe (2 of 2 runs per side, 2026-12-10, PR sh-shared-stdin-order) | `error ENOENT stdin:close stdout:end stderr:end stderr:close close:-2 stdout:close` (called from main script, a timer or a tick: `stdin:close` last) | `stdin:close` last whatever the caller's phase |
| `spawn('kill', ['-USR2', String(process.pid)])` | Workbench, SDK | 8b | `close 0`, `SIGUSR2` delivered | `close 1`, no signal |

Rows on the browser hosts only where a command other than `node` takes this route. Fault:
`provenance-lie` (a wrong exit code is success-shaped).

Dedup: `same-realm-child-async-throw-ownership` (throws), `same-realm-child-process-object-shape`
(members), `child-stdin-destroy-no-eof` (stdin destroy); `'spawn'` is emitted since PR #729.

2026-12-12, in-process probes on `92efd5ea6` and `121a39b6d` against Node v24.16.0.
After a Promise turn a child starts a grandchild that prints whether its `ppid`
matches the child's pid after 15 ms. Nested `spawn` prints true on all three.
With `execFile` or `util.promisify(execFile)` Node prints true. Both rifty builds
exit 0 with empty stdout, or print false if a 40 ms child timer holds them open.
The child neither owns the grandchild's lifetime nor supplies its parent pid.

A CJS dependency loaded through `module.createRequire` schedules
`setTimeout(() => process.stdout.write(process.arch), 15)`. Node prints its CPU.
Both builds close the child with exit 0 and empty stdout. The free timer bypasses
the child's tracked timers. On `121a39b6d` both `globalThis.setTimeout` and
`require('timers').setTimeout` keep the child alive and print `wasm32`.

## Next

Owner runtime-js (same-realm child lifecycle). RED first: the 8b rows.
