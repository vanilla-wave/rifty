---
area: shell
status: draft
title: "`sh -c` reports a missing command in dash's words"
created: 2026-12-09
why: "a Node program reading exec's stderr for a missing command sees bash's terminal wording, not `/bin/sh`'s; exit 127 already matches"
sources: [tools/node-parity-runner/cases/child_process/shell-command.case.ts, tests/conformance/builtins/child-process-plan-ipc.test.ts]
code: [packages/shell/src/shell.ts]
---

## Context

Found while fixing PR #729's conformance pins (2026-12-09). Oracle, Node 24.16.0,
`/bin/sh` = dash:

```console
exec('definitely-not-a-command') → code 127, stderr '/bin/sh: 1: definitely-not-a-command: not found\n'
```

rifty (`exec` through the shell executor, `binSh` mode): code 127, stderr
`definitely-not-a-command: command not found\n` — the interactive terminal's
(bash-like) line, used for `/bin/sh` too. Parity `shell-command` compares only
the code. dash's line carries the `-c` line number (`1:` for a one-line `-c`).

## Question

Which other `/bin/sh` diagnostics differ the same way (`cd`, redirects, bad
interpreter), and does the line number need a line-counting parser state?
Settled at pickup with a parity row on stderr.
