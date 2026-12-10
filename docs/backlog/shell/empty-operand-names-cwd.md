---
area: shell
status: draft
title: shell's empty operand names the cwd (`rm -rf ""` removes it)
created: 2026-12-10
why: a script with an empty variable (`rm -rf "$DIR"`) deletes the whole cwd in rifty; GNU rm names nothing and removes nothing
sources: [PR-757]
code: [packages/shell/src/commands/_shared.ts, packages/shell/src/commands/rm.ts, packages/shell/src/commands/ls.ts, packages/shell/src/commands/touch.ts, packages/shell/src/commands/cp.ts, packages/shell/src/commands/mv.ts, packages/shell/src/commands/mkdir.ts]
---

## Context

Found by review round 2 of PR #757 (one-path-walk). Same on main. Data loss: `rm -rf "$UNSET"` is an
ordinary script line. GNU coreutils 9.4 takes `""` as a name of nothing; rifty's sh resolves it to
the cwd: every command family absolutizes its operand with `_shared.ts:25` `resolve(cwd, p)` =
`walkPath(`${cwd}/${p}`)`, so `""` → `cwd/` → the cwd.

| Command | Where the operand is resolved | GNU (bash 5.2.21, coreutils 9.4, `LC_ALL=C`) | rifty |
|---|---|---|---|
| `rm -rf ""` | `commands/rm.ts:39` (removal `:72` `fs.rmSync`) | exit 0, nothing removed | exit 0, the cwd removed |
| `rm -r ""` | same | exit 1 `rm: cannot remove '': No such file or directory` | exit 0, the cwd removed |
| `rm -f ""` | same (cwd is a directory, no `-r`: `:53` refusal) | exit 0 | exit 1 `Is a directory` |
| `ls ""` | `commands/ls.ts:256` | exit 2 `ls: cannot access '': No such file or directory` | exit 0, lists the cwd |
| `touch ""` | `commands/touch.ts:44` | exit 1 `touch: cannot touch '': No such file or directory` | exit 0, touches the cwd |
| `cp f ""` | `commands/cp.ts:181` (dest) | exit 1 `cp: cannot create regular file '': No such file or directory` | exit 0, copies into the cwd onto `f` |
| `mv f ""` | `commands/mv.ts:135` (dest) | exit 1 `mv: cannot overwrite directory '' with non-directory` | exit 0, moves into the cwd onto `f` |
| `mkdir -p ""` | `commands/mkdir.ts:39` | exit 1 `mkdir: cannot create directory '': No such file or directory` | exit 0 |

Row: `packages/shell/tests/empty-operand-declared.test.ts` (GNU measured live in a temp dir: exit
status and tree; rifty pinned): the fix turns its rifty rows to GNU's. Other `resolve` users
(`cat`, `head`, `cd ""`, …) not measured. The vfs reading (`askedPath`) already answers `ENOENT` for
`""`; a command moved onto it (`vfs/one-path-walk-for-consumers`) gets this for free, but this item
does not wait for that unit.

Owner: shell. Trigger: any script with an empty operand. Compat: ⚠️ `docs/public/compat/shell.md`.

Dedup (2026-12-10): «empty» in titles, `code:` and traps: only the runtime-js item (closed by PR #757).

## Challenge

challenge: 2026-12-10 — none (finding capture; README §Challenge)
