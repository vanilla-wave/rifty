---
area: vfs
status: draft
title: Consumers that still cut a path before calling the store (the shell's commands, its program lookups, a child's `cwd`)
created: 2026-12-09
why: "Each consumer that decides alone what a path asks for drops it: shell `rm f/` deletes `f` and `echo x > dangling/` creates the link's target where bash refuses; vfs's walk (`askedPath` + the link view) answers as Linux for `node:fs`, the sandbox, the owner's page reads and `spawn`/`execFile` since PR one-path-walk — the shell's commands do not stand on it yet"
sources: [PR-733, ADR-0596]
code: [packages/shell/src/shell.ts, packages/shell/src/commands/_shared.ts, packages/shell/src/commands/rm.ts, packages/shell/src/commands/mv.ts, packages/shell/src/commands/cp.ts, packages/shell/src/commands/touch.ts, packages/shell/src/commands/ls.ts, packages/shell/src/commands/realpath.ts, packages/shell/src/command-resolver.ts, packages/shell/src/commands/env.ts, packages/shell/src/executable-file.ts, packages/runtime-js/src/internal/node-entry-path.ts, packages/vfs/src/path.ts]
---

## Context

Linux decides what a path asks for in one place, the kernel's walk (path_resolution(7)): a
trailing `/` or final `.` wants a directory there with the final link followed, the final
component is typed (a name, `.`, `..`, the root), and the walk follows at most 40 links
(`MAXSYMLINKS`) in all. In rifty that walk is vfs's: `askedPath(raw, cwd)` reads the string once
(`entry`, `path`, `slashed`, `name`), the link view (`LinkResolvingFsSync`) follows the links on
it under one 40-link budget (`landing` for `mkdir -p` + open, `refuseDirectoryCreate` for a create
through a link to `x/`). PR one-path-walk moved `node:fs`, the sandbox `writeFile`, the owner page
read and the `spawn`/`execFile` lookup onto it (their declared cells: 0). Left: consumers that
still cut the path themselves.

Members, declared and pinned both ways where a table exists (a fix reds its row; expected values
recorded from the real program, never from rifty's own view):

| Consumer | Cells off / all | Table | Main |
|---|---|---|---|
| shell commands acting on the name: `>`, `>>`, `touch`, `rm`, `rm -r`, `mv` (from/to), `cp` (from/to), `ls`, `realpath` (`commands/_shared.ts:26` `readPath` = vfs `walkPath`, which drops a final `.` and a trailing `/`) | 156 / 456 | `packages/shell/tests/links-trailing-slash.test.ts` over GNU bash 5.2.21, coreutils 9.4 (`packages/shell/fixtures/links-trailing-slash/linux.json`, `capture.mjs`; rifty's rows `rifty-declared.json`) | 48 of the 156 (`f/`, `nothere/` operands) off before PR #733 too; 108 are link cells; none answered as bash |
| shell program lookups with a `/` in the name: `command-resolver.ts:107` (a command `dir/../prog`), `commands/env.ts:61` (`env dir/../prog`), `executable-file.ts:196` (`#!/usr/bin/env dir/../prog`), and `executable-file.ts:101` `pathDirectories` (a `PATH` entry with `..` after a link) — `normalizePath` cuts a `..` after a link by name; `pathDirectories` also feeds `spawn`/`execFile`'s bare-name search | none measured | — (the `spawn`/`execFile` row of a name with `/` is Node's: `child_process/exec-file-path-dotdot-after-link`) | same |
| child `cwd` option (`spawn(…, { cwd })`, `runtime-js/src/internal/node-entry-path.ts:15` `buildChildExecutionPlan`): `normalizePath` cuts a `..` after a link by name; Linux's `chdir` in the child walks it (its `process.cwd()` is the physical path; `process.chdir` already walks through the link view) | none measured | — | same |
| `walkPath` users outside the shell commands: `shell/src/language-service.ts:169` (completion dir), `workbench/src/glue/package-mutation-executor.ts:352` | none measured | — | same |

Of the shell's 156: 117 succeed where bash refuses (the demand dropped), 34 refuse with another
error text, 3 (`rm -r` of a link to a directory) leave another tree, 2 (`realpath dangling/`,
`realpath nothere/`) fail where bash prints the path. 93 leave another tree than bash's: `rm f/`
deletes `f`, `echo x > dangling/` creates `nope`, `echo x > f/` / `>> f/` write `f`, `mv f/ moved`
moves it; the other way, `rm -r dir/` keeps what bash removes. Shell readers and walkers (`cat`,
`head`, `tail`, `wc`, `grep`, `<`, `find`, `grep -r`) answer as bash in the same table. Compat ⚠️:
`docs/public/compat/shell.md`.

Direction: each member takes `askedPath` (and the link view's walk) for what the path asks for and
cuts nothing; `walkPath` then has no user left and goes.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
