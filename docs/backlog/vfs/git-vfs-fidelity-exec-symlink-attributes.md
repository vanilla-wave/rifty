---
area: vfs
status: draft
title: "git fidelity left after ADR-0596: mode-only changes, other tree modes, attributes"
created: 2026-06-23
why: Exec bit and symlinks now reach git (ADR-0596); a mode-only change is still invisible to status/diff, modes other than 100644/100755/120000 throw, and `.gitattributes` filters are absent
sources: [ADR-0596, ADR-0167, docs/public/compat/git.md, docs/backlog/shell/git-command-isomorphic.md]
code: [packages/git/src/fs-adapter.ts, packages/git/src/worktree-entry.ts, packages/git/src/git.ts, packages/shell/src/commands/git.ts]
---

## Context

Delivered (2026-12-09, ADR-0596): through a namespace `FsSync` view (`vfsToGitFs`, sync
adapter) `add` records owner x → `100755`, a link → `120000` (blob = target); checkout,
`restore`, `reset --hard` write links and the x bit (`worktree-entry.ts`); a worktree link is
a leaf; tree SHA-1s match git 2.43 (`packages/git/tests/modes-links.test.ts`).

Left:

- Mode-only change (`100644`↔`100755`) is not reported:
  `status` rides isomorphic-git 1.38.5 `statusMatrix`, which compares oids only; `diff` emits
  no `old mode`/`new mode` lines. Compat git.md ⚠️.
  `revert`'s clean check is as blind: a content commit then `chmod 755 f`, `git revert HEAD` —
  git 2.43 exits 128 ("Your local changes … would be overwritten by merge: f"), `f` kept; rifty
  reverts and puts back `100644` (declared row: `packages/shell/tests/git-links.test.ts`).
- `writeWorktreeEntry`: any other mode (e.g. `160000` gitlink) →
  `NotImplementedError('git.worktree.mode')`.
- `.gitattributes` (`text`, `eol`, clean/smudge): absent (compat git.md ❌) — apply the subset
  or reject loudly; parity against real git tree SHA for CRLF-normalized files.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
