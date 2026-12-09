---
area: shell
status: draft
title: After `cd` through a link, file paths resolve `..` physically and `pwd -P` prints the real path, as in bash
created: 2026-12-09
why: `cd ln; cat ../top` reads the link's sibling in rifty, the target's sibling in bash — a silent wrong file
sources: [docs/adr/vfs/0596-symbolic-links-and-permission-bits-in-the-vfs.md]
code: [packages/shell/src/shell.ts, packages/shell/src/commands/cd.ts, packages/shell/src/commands/pwd.ts]
---

## Context

Found by PR #733 cross-review round 1. GNU bash 5.2.21 (WSL Linux, `bash --noprofile --norc -c`)
vs rifty `Shell.run` over `MemoryFsSync` (branch `t3/vfs-modes-links`), 2026-12-09, same tree
`/w/top` = `T`, `/w/real/top` = `R`, `/w/ln -> real/sub`, cwd `/w`:

| after `cd ln` | bash | rifty |
|---|---|---|
| `cat ../top` | `R` (kernel `..` of `real/sub`) | `T` |
| `pwd` | `/w/ln` | `/w/ln` |
| `pwd -P` | `/w/real/sub` | `/w/ln` |
| `cd ..; pwd` | `/w` (logical) | `/w` |

The shell joins `cwd + rel` lexically (`joinPath`), so the link view never sees the `..`.
Open: a Node child spawned from that cwd — real Node's `process.cwd()` is getcwd(3), the
physical path; rifty's not probed.

Owner: shell. Trigger: a script/agent working inside a linked dir (pnpm `node_modules/<pkg>`)
with `..` paths. Compat: none yet.

Dedup (2026-12-09): «pwd -P», «logical», «physical», «cd» + link in backlog titles/`code:`, traps,
ADR declined concepts: no item.
