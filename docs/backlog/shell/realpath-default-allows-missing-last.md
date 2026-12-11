---
area: shell
status: draft
title: `realpath nope` prints the path as GNU does (its default is `-E`: only the last name may be missing)
created: 2026-12-11
why: "rifty's realpath without flags is `-e`: `realpath nope` exits 1 where GNU prints `/t/nope`, exit 0 — a script computing a path to create next fails"
sources: [docs/public/compat/shell.md]
code: [packages/shell/src/commands/realpath.ts]
---

## Context

Declared in `realpath.ts`'s header («Divergence: GNU's default is `-E`», 2026-12-09) with no
item; measured again by PR t3/shell-empty-operand. Same on main. Measured live (bash 5.2.21, coreutils 9.4,
`LC_ALL=C`, cwd `/t` holds `d/`, `f`):

| command | GNU | rifty |
|---|---|---|
| `realpath nope` | exit 0, stdout `/t/nope` | exit 1, `realpath: nope: No such file or directory` |
| `realpath nope/x` | exit 1, `realpath: nope/x: No such file or directory` | same |

`vfs/one-path-walk-for-consumers` holds the `realpath nothere/` / `realpath dangling/` cells
(trailing `/`); this item is the default mode for a plain final name.

Owner: shell. Trigger: `realpath` of a path not yet created. Compat: ⚠️ `docs/public/compat/shell.md`.

Dedup (2026-12-11): «realpath» in backlog titles/`code:`: `vfs/one-path-walk-for-consumers`
(trailing-slash cells only); traps: none.
