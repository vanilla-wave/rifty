---
area: shell
status: draft
title: "`find -L` / `find -H` (follow links) throw NotImplementedError"
created: 2026-12-09
why: The VFS has links now (ADR-0596); `find` walks only as `-P` (never follow), so a GNU `find -L` over a pnpm-style tree fails loudly
sources: [ADR-0596, docs/backlog/shell/grep-find-frozen-gnu-fixtures.md]
code: [packages/shell/src/commands/find.ts]
---

## Context

`find.ts` `parse`: a leading `-H`/`-L` → `NotImplementedError('shell.find.-H' | 'shell.find.-L',
'… (follow links) not implemented')`; `-P` (the GNU default) and `-type l` work. GNU behavior
for `-L`/`-H` (loop detection, `-type` on the target) not probed: no GNU findutils oracle here
(`find --version` → bfs 4.1.1; `shell/grep-find-frozen-gnu-fixtures`). Not the usage-error
nits of `shell/find-ls-usage-error-fidelity`.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
