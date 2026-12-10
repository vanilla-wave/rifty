---
area: shell
status: draft
title: shell's empty operand names the cwd (`rm -rf ""` removes it)
created: 2026-12-10
why: a script with an empty variable (`rm -rf "$DIR"`) deletes the whole cwd in rifty; GNU rm names nothing and removes nothing
sources: [PR-757]
code: [packages/shell/src/commands/rm.ts, packages/shell/src/commands/_shared.ts]
---

## Context

Found by review round 2 of PR #757 (one-path-walk). GNU coreutils 9.4 takes `""` as a name of
nothing (`No such file or directory`, tree untouched); rifty's sh commands resolve it to the cwd:
`rm -rf ""` / `rm -r ""` remove the cwd itself (data loss), `ls`, `touch`, `cp f ""`, `mv f ""`,
`mkdir -p ""` succeed where GNU fails, `rm -f ""` exits 1 (GNU 0). Same on main. Row:
`packages/shell/tests/empty-operand-declared.test.ts` (GNU measured live, rifty pinned; a fix reds
it). The vfs reading (`askedPath`) already answers `ENOENT` for `""`; the shell commands do not go
through it yet (`vfs/one-path-walk-for-consumers`).

Owner: shell. Trigger: any script with an empty operand. Compat: ⚠️ with the shell's link rows.

Dedup (2026-12-10): «empty» in titles, `code:` and traps: only the runtime-js item (closed by PR #757).

## Challenge

challenge: 2026-12-10 — none (finding capture; README §Challenge)
