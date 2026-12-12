---
area: shell
status: draft
title: `>`/`>>` targets are opened as bash opens them: every one, before the command runs
created: 2026-12-11
why: "`rm f > nodir/x` removes f in rifty; bash fails the open and never runs rm — a command with side effects runs while its output has nowhere to go"
sources: [packages/shell/tests/empty-operand-declared.test.ts, docs/public/compat/shell.md]
code: [packages/shell/src/shell.ts]
---

## Context

Found by PR t3/shell-empty-operand (the `> ""` cells). Same on main. `shell.ts` flushes the
`>`/`>>` target after the command ran (`redirectTo` block, `resolve` then `writeFileSync`); bash
opens every target, left to right, before the command, a failed open = exit 1, the command not
run. Only the rightmost `>` is kept (`shell.ts` redirect scan). `<` is opened first already (the
command does not run), only its wording differs. The `shell.ts` comment «bash opens `> f` before
running» describes the truncation of an empty output only, not the order.

Measured live (bash 5.2.21, coreutils 9.4, `LC_ALL=C`, cwd holds `d/` and `f`):

| command | bash: exit · stderr · tree | rifty |
|---|---|---|
| `rm f > nodir/x` | 1 · `bash: line 1: nodir/x: No such file or directory` · `d f` | 1 · `rm: redirect write failed: nodir/x: ENOENT: /t/nodir/x [EREDIRECT]` · **`d`** (f removed) |
| `touch g > nodir/x` | 1 · same · `d f` | 1 · `touch: redirect write failed: …` · **`d f g`** |
| `mkdir n > nodir/x` | 1 · same · `d f` | 1 · `mkdir: redirect write failed: …` · **`d f n`** |
| `rm f > ""` | 1 · `bash: line 1: : No such file or directory` · `d f` | 1 · `rm: redirect write failed: : ENOENT:  [EREDIRECT]` · **`d`** |
| `echo x > nodir/x > b` | 1 · `bash: line 1: nodir/x: No such file or directory` · `d f` | **0** · no stderr · `b` created |
| `echo x > a > b` | 0 · `a` empty, `b` = `x` | 0 · only `b` |
| `nosuchcmd > f` (f = `hi`) | 127 · `f` emptied | 127 · `f` = `hi` |
| `cat f > f` (f = `hi`) | 0 · `f` emptied | 0 · `f` = `hi` |
| `cat f < nope` / `rm f < nope` | 1 · `bash: line 1: nope: No such file or directory` · `d f` | 1 · `cat: nope: No such file or directory` / `rm: nope: …` · `d f` |

Declared cells: `echo x > ""`, `echo x >> ""`, `cat < ""`, `> ""`, `>> ""`, `< ""`, `X=1 > ""` in
`packages/shell/tests/empty-operand-declared.test.ts` (commandless `>`/`>>` have no command in
`shell.ts` and exit 127 `: command not found` for any operand, e.g. `> f`; `< ""` exits 1 with
`: : No such file or directory`). `shell/dev-null-device` shares the `[EREDIRECT]` wording, not
the ordering.

Owner: shell. Trigger: any script redirecting into a missing directory. Compat: ⚠️
`docs/public/compat/shell.md`.

Dedup (2026-12-11): «redirect» in shell titles/`code:` (`fd-redirects`, `dev-null-device`,
`redirect-target-glob-and-quote-handling`): none owns the open order; traps: none. Two rows were
noted unowned in `terminal/reference/review-2026-06-07.md` («`cmd-not-found > f` does not
truncate», «`echo > a > b` truncates only `b`»): this item owns them now.
