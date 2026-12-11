---
area: shell
status: draft
title: cp/mv/cat/realpath diagnostics name the operand as GNU prints it (as typed, coreutils 9.4 wording, quoted)
created: 2026-12-11
why: "rifty's cp/mv name absolute paths (`cannot stat '/t/nope'`) and pre-9.4 wording (`target 'X' is not a directory`); cat/realpath name `a b` bare — scripts and agents matching GNU's text read another message"
sources: [packages/shell/tests/empty-operand-declared.test.ts, docs/public/compat/shell.md]
code: [packages/shell/src/commands/cp.ts, packages/shell/src/commands/mv.ts, packages/shell/src/commands/cat.ts, packages/shell/src/commands/realpath.ts, packages/shell/src/commands/_shared.ts]
---

## Context

Found by PR t3/shell-empty-operand. Same on main. Exit status and tree equal GNU in every row;
only the text differs. Measured live (bash 5.2.21, coreutils 9.4, `LC_ALL=C`, cwd `/t` holds `d/`, `f`):

| command | GNU stderr | rifty stderr |
|---|---|---|
| `cp nope x` | `cp: cannot stat 'nope': No such file or directory` | `cp: cannot stat '/t/nope': …` |
| `mv nope x` | `mv: cannot stat 'nope': No such file or directory` | `mv: cannot stat '/t/nope': …` |
| `cp f d nope` / `mv f d nope` | `cp: target 'nope': No such file or directory` | `cp: target 'nope' is not a directory` |
| `cp f d f` / `mv f d f` | `cp: target 'f': Not a directory` | `cp: target 'f' is not a directory` |
| `cp f nodir/x` | `cp: cannot create regular file 'nodir/x': No such file or directory` | `cp: No such file or directory` (no name) |
| `mv f nodir/x` | `mv: cannot move 'f' to 'nodir/x': …` | `mv: cannot move '/t/f' to '/t/nodir/x': …` |
| `cp d x` | `cp: -r not specified; omitting directory 'd'` | `… omitting directory '/t/d'` |
| `realpath -e "a b"` | `realpath: 'a b': No such file or directory` | `realpath: a b: …` |
| `cat "a b"` | `cat: 'a b': No such file or directory` | `cat: a b: No such file or directory` |
| `cp -n f x` / `cp -rn l ""` / `cp -rnv l ""` | stderr includes `cp: warning: behavior of -n is non-portable and may change in future; use --update=none instead` | no warning (empty stderr) |

The `''` name alone is quoted today (`_shared.ts` `bareName`, coreutils `quotef`); every other
name needing GNU's shell-escape quoting prints bare. cp's `CpRefusal` messages are built from the
absolute paths too. Declared cells: `cp f d ""`, `mv f d ""`, `cp -rn l ""`, `cp -rnv l ""`,
`cp -r . .` in `packages/shell/tests/empty-operand-declared.test.ts`.

Owner: shell. Trigger: any failing cp/mv/cat/realpath. Compat: ⚠️ `docs/public/compat/shell.md`.

Dedup (2026-12-11): «cannot stat», «is not a directory», «quot» in backlog and traps: none
(`vfs/one-path-walk-for-consumers` counts error-text cells of `name/` operands, not these).
