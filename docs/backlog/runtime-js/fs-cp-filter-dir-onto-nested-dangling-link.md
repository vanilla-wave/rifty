---
area: runtime-js
status: draft
title: "`cpSync` with `filter` copying a directory onto a nested dangling link fails at the first file, as Node; never creates the link's target"
created: 2026-12-09
why: rifty creates the dangling link's target and copies into it where Node refuses — a write outside the destination tree
sources: [docs/adr/vfs/0596-symbolic-links-and-permission-bits-in-the-vfs.md]
code: [packages/runtime-js/src/builtins/fs-cp.ts]
---

## Context

Found by PR #733 cross-review round 4 (pre-existing in that PR's walk). Node 24.16.0 (Linux) vs
rifty (branch `t3/vfs-modes-links`), 2026-12-09: `s/` holds `sub/f` and `g`, `d/` holds
`sub -> ../missing` and `g -> ../missing2`; `fs.cpSync('s', 'd', { recursive: true, filter: () => true })`:

| | Node | rifty |
|---|---|---|
| result | `ENOENT: no such file or directory, copyfile 'c0/s/sub/f' -> 'c0/d/sub/f'` | ok |
| `missing` | absent | directory with `f` |

`promises.cp` (`ERR_FS_CP_DIR_TO_NON_DIR`) and `dereference: true` (`EEXIST mkdir`) match Node.
`cpSync` without `filter` aborts Node itself (`std::filesystem` `File exists`): nothing to match.

Cause: the JS walk's `EEXIST` guard (`created && (top || dereference)`) lets a nested dangling
link without `dereference` reach `mkdirSync({recursive:true})`, which creates the target.
Node's JS walk finds the dest by `lstat`, sees a link, skips `mkdir` and copies the children
into it — the first copy fails.

Owner: runtime-js. Trigger: a tree copy with `filter` onto a destination holding dangling
directory links (pnpm-style `node_modules` copied over a stale one). Compat: none yet.

Dedup (2026-12-09): «cp», «dangling», «filter» in backlog titles/`code:`: no item.
