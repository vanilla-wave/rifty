---
area: shell
status: draft
title: cp -r of a symlink onto itself (`cp -r l .`, `cp -r l l`) deletes the symlink
created: 2026-12-11
why: "data loss on main: `copyNode` unlinks `dst` before `readlinkSync(src)`, so copying a symlink onto itself destroys the symlink and fails ENOENT instead of GNU's `same file` refusal"
sources: [packages/shell/src/commands/cp.ts]
code: [packages/shell/src/commands/cp.ts]
---

## Context

Observed live during PR #765 review (same on `main`, unrelated to empty operands).
In `packages/shell/src/commands/cp.ts` (`copyNode`), the symlink branch does `if (existing) fs.rmSync(dst, {}); fs.symlinkSync(fs.readlinkSync(src), dst);` without checking whether `src` and `dst` are the same entry.

Measured live (bash 5.2.21, coreutils 9.4, `LC_ALL=C`, cwd `/t` holding `f="f"`, `l -> f`):
- `cp -r l .`:
  - GNU: exit `1`, stderr `cp: 'l' and './l' are the same file\n`, entries `["f", "l"]`.
  - rifty: exit `1`, stderr `cp: No such file or directory\n`, entries `["f"]` (`l` deleted).
- `cp -r l l`:
  - GNU: exit `1`, stderr `cp: 'l' and 'l' are the same file\n`, entries `["f", "l"]`.
  - rifty: exit `1`, stderr `cp: No such file or directory\n`, entries `["f"]` (`l` deleted).

Owner: shell. Trigger: `cp -r` / `cp -R` where a symlink source resolves to the same path as its destination.

Dedup (2026-12-11): searched `docs/backlog/shell/` and `docs/backlog/vfs/` for `same file` / symlink `cp`: no match; traps: none.
