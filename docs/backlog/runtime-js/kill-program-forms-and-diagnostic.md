---
area: runtime-js
status: draft
title: "`kill` program: one form only, failures print a JS stack"
created: 2026-12-09
why: "a guest checking a pid (`kill -0`) or signalling a gone one through `exec` gets a rifty stack trace on stderr, not dash's line"
sources: [tools/node-parity-runner/cases/child_process/exec-children-reaped.case.ts, docs/backlog/playground/reference/nodemon-3.1.14-node-probe.md]
code: [packages/runtime-js/src/builtins/child_process.ts]
---

## Context

Found in PR #729 (2026-12-09) while writing parity `exec-children-reaped`. The
machine program `kill` (`child_process.ts` `runKill`) takes only nodemon's
`kill -USR2 <pid>`. Oracle Node 24.16.0, `/bin/sh` = dash, read from a `node -e`
child (parity runner, `child-worker`):

```console
exec('kill -USR2 999999')    node:  code 1, stderr "/bin/sh: 1: kill: No such process\n\n"
                             rifty: code 1, stderr "Error: kill: (999999) - No such process\n    at runKill (…)\n    at …"
exec('kill -0 ' + own pid)   node:  code null (success), stderr ""
                             rifty: code 1, stderr "NotImplementedError: Not implemented: child_process.kill (unsupported kill form: kill -0 2)\n    at runKill (…)"
```

Exit codes match for ESRCH; stderr does not. Other forms (`-0`, `-TERM`,
`-s SIG`, several pids) are a loud throw, but no compat ❌ row names them.

## Question

Which `kill` forms do real guests send through `exec` (nodemon, tree-kill,
cross-env, concurrently)? And should a program failure in `binSh` mode print dash's
`/bin/sh: 1: <cmd>: <msg>` line instead of the error's stack (shared with
`docs/backlog/shell/sh-not-found-diagnostic.md`)? Settled at pickup with a parity
row on stderr.
