---
area: vfs
status: draft
title: Consumers that cut a path before calling the store drop what the path asks for (a trailing `/` or `.`, one link budget per walk)
created: 2026-12-09
why: "Each consumer decides alone what a path asks for — fs-path `slashed`, shell `readPath`, sandbox `opPath`/`landingDir`, the owner's realm view: shell `rm f/` deletes `f` and `echo x > dangling/` creates the link's target where bash refuses, the sandbox `writeFile` lands through 41-42 links where Node answers `ELOOP`, the owner's page read lands a link to `a.js/` on the file where the guest gets `ENOTDIR`"
sources: [PR-733, ADR-0596]
code: [packages/runtime-js/src/builtins/fs-path.ts, packages/shell/src/shell.ts, packages/shell/src/commands/_shared.ts, packages/shell/src/commands/rm.ts, packages/shell/src/child-commands.ts, packages/shell/src/commands/mv.ts, packages/shell/src/commands/cp.ts, packages/shell/src/commands/touch.ts, packages/isolate-host/src/sandbox-paths.ts, packages/vfs/src/links.ts, packages/workbench/src/workers/workbench-project-vfs-reads.ts]
---

## Context

Linux decides what a path asks for in one place, the kernel's walk (path_resolution(7)): a
trailing `/` or final `.` wants a directory there with the final link followed, and the walk
follows at most 40 links (`MAXSYMLINKS`) in all. rifty decides it in every consumer that cuts the
path before calling the store. PR #733 fixed the members its reviews found one by one; rounds 6 and
7 found second members of the same classes in other consumers.

Direction (PR #733 manager's decision, r7): one walk in vfs that takes the raw path string plus an
intent (read, create, remove, the final link followed or not), called by every consumer; no
consumer cuts a path. A PR of its own with its own table (consumers × shapes), after #733.

Members, declared and pinned both ways (a fix reds its row; expected values recorded from the real
program, never from rifty's own view):

| Consumer | Cells off / all | Table | Main |
|---|---|---|---|
| shell commands acting on the name: `>`, `>>`, `touch`, `rm`, `rm -r`, `mv` (from/to), `cp` (from/to), `ls`, `realpath` | 156 / 456 | `packages/shell/tests/links-trailing-slash.test.ts` over GNU bash 5.2.21, coreutils 9.4 (`packages/shell/fixtures/links-trailing-slash/linux.json`, `capture.mjs`; rifty's rows `rifty-declared.json`) | 48 of the 156 (`f/`, `nothere/` operands) off on main too; 108 are link cells (main has no links); none answered as bash on main |
| sandbox `writeFile` (its `mkdir -p` landing walk budgets 40 links per component) | 6 / 35 | `packages/isolate-host/tests/sandbox-link-hops.test.ts` (live Node oracle) | no links on main |
| owner page read (`atomicFile` over the realm view: `#targetIn` drops a target's trailing `/`/`.`) | 2 / 234 (readFile, readdir) | `packages/workbench/src/workers/workbench-project-vfs-reads.test.ts` (live Node oracle) | no links on main |
| child-command lookup of `spawn`/`execFile` (no shell; #729's `createShellChildCommands`): a path with `..` after a link cut by name before the `#!` is read | 6 / 6 (`dir/../prog` × 3 forms × `execFile`, `spawn`) | `tools/node-parity-runner/cases/child_process/exec-file-path-dotdot-declared.test.ts` (live Node oracle); the `/bin/sh` route (`exec`) is Node's (`exec-path-dotdot-after-link`) | no links on main |

Shell readers and walkers (`cat`, `head`, `tail`, `wc`, `grep`, `<`, `find`, `grep -r`) answer as
bash in the same table (PR #733 `readPath`). Of the 156: 117 succeed where bash refuses (the demand
dropped), 34 refuse with another error text, 3 (`rm -r` of a link to a directory) leave another
tree, 2 (`realpath dangling/`, `realpath nothere/`) fail where bash prints the path. 93 of the 156 shell cells leave another tree than
bash's: `rm f/` deletes `f`, `echo x > dangling/` creates `nope`, `echo x > f/` / `>> f/`
write `f`, `mv f/ moved` moves it; the other way, `rm -r dir/` keeps what bash removes (it
empties the directory the link names, then `Not a directory`). Compat ⚠️: `docs/public/compat/shell.md`, `docs/public/compat/isolate-host.md`.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
