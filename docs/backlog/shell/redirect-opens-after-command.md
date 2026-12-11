---
area: shell
status: draft
title: a failing `>`/`>>`/`<` redirect still runs the command (bash opens first and runs nothing)
created: 2026-12-11
why: "`rm f > nodir/x` removes f in rifty; bash fails the open and never runs rm — a command with side effects runs while its output has nowhere to go"
sources: [packages/shell/tests/empty-operand-declared.test.ts, docs/public/compat/shell.md]
code: [packages/shell/src/shell.ts]
---

## Context

Found by PR t3/shell-empty-operand (the `> ""` cells). Same on main. `shell.ts` flushes the
`>`/`>>` target after the command ran (`redirectTo` block, `resolve` then `writeFileSync`); bash
opens it before the command, a failed open = exit 1, the command not run. `<` is opened first
already (the command does not run), only its wording differs.

Measured live (bash 5.2.21, coreutils 9.4, `LC_ALL=C`, cwd holds `d/` and `f`):

| command | bash: exit · stderr · tree | rifty |
|---|---|---|
| `rm f > nodir/x` | 1 · `bash: line 1: nodir/x: No such file or directory` · `d f` | 1 · `rm: redirect write failed: nodir/x: ENOENT: /t/nodir/x [EREDIRECT]` · **`d`** (f removed) |
| `touch g > nodir/x` | 1 · same · `d f` | 1 · `touch: redirect write failed: …` · **`d f g`** |
| `mkdir n > nodir/x` | 1 · same · `d f` | 1 · `mkdir: redirect write failed: …` · **`d f n`** |
| `rm f > ""` | 1 · `bash: line 1: : No such file or directory` · `d f` | 1 · `rm: redirect write failed: : ENOENT:  [EREDIRECT]` · **`d`** |
| `cat f < nope` / `rm f < nope` | 1 · `bash: line 1: nope: No such file or directory` · `d f` | 1 · `cat: nope: No such file or directory` / `rm: nope: …` · `d f` |

Declared cells: `echo x > ""`, `echo x >> ""`, `cat < ""` in
`packages/shell/tests/empty-operand-declared.test.ts` (exit and tree = bash, stderr rifty's).
`shell/dev-null-device` shares the `[EREDIRECT]` wording, not the ordering.

Owner: shell. Trigger: any script redirecting into a missing directory. Compat: ⚠️
`docs/public/compat/shell.md`.

Dedup (2026-12-11): «redirect» in shell titles/`code:` (`fd-redirects`, `dev-null-device`,
`redirect-target-glob-and-quote-handling`): none owns the open order; traps: none.
