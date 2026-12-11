---
area: shell
status: draft
title: git init <dir> silently ignores its directory operand and initializes the cwd
created: 2026-12-11
why: "`runGit` calls `makeShellGit(ctx.cwd, ctx).client.init()` without reading positional directory operands or flags, so `git init x` creates `.git` in the cwd instead of `x/.git`"
sources: [packages/shell/src/commands/git.ts]
code: [packages/shell/src/commands/git.ts]
---

## Context

Observed live during PR #765 review (same on `main`; PR #765 only rejects empty positional `""`).
In `packages/shell/src/commands/git.ts` (`runGit`, `sub === 'init'`), positional directory operands and flags other than empty-directory detection are ignored.

Measured live (bash 5.2.21, git 2.43.0, `LC_ALL=C`, cwd `/t` holding `f="f"`, `l -> f`):
- `git init x`:
  - GNU: exit `0`, creates `/t/x/.git/`, entries `["f", "l", "x"]`.
  - rifty: exit `0`, creates `/t/.git/` in cwd, entries `[".git", "f", "l"]`.
- `git init --separate-git-dir ""`, `git init --object-format ""`, `git init -b "" x`:
  - GNU: exit `128`; rifty: exit `0`, initializes cwd.

Owner: shell. Trigger: `git init <dir>` or `git init` with options.

Dedup (2026-12-11): searched `docs/backlog/shell/` for `git init`: no match; traps: none.
