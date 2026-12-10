---
area: kernel
status: draft
title: rifty's machine presents no FHS system directories (`/etc`, `/usr/lib`, `/opt`, …)
created: 2026-12-10
why: a program naming a path through a system directory (`/usr/lib/../bin/sh`) finds nothing where Linux has it
sources: [PR-757]
code: [packages/shell/src/child-commands.ts]
---

## Context

rifty's machine holds only what the store holds, plus its own programs in `/bin`, `/usr/bin`,
`/usr/local/bin` (no entries; `child-commands.ts` `MACHINE_DIRS`, with `/usr`, `/usr/local`). A guest's
`fs.statSync('/etc' | '/usr/lib' | '/opt' | '/usr' | '/bin')` is `ENOENT`, in-process and in a child
(measured 2026-12-10 through the parity harness; no rifty code creates them). Linux's walk on that
machine is `ENOENT` for a `..` after them: `spawn('/usr/lib/../bin/sh')`, `/etc/../bin/sh` — Node on
Linux runs `sh`. A ceiling of the machine's contents, not of the walk.

Main answered these cells by taking every `..` by name (and so also ran `/nonexistent/../bin/sh` and
`L/../…` through a link lexically, Linux `ENOENT`); PR #757's lookup walks as execve does and no
longer does: declared row `tools/node-parity-runner/cases/child_process/exec-file-absent-system-dir-declared.test.ts`
(pinned both ways). Compat ⚠️ `docs/public/compat/process.md` row «Commands other than `node`».

Also: Linux here has `/bin -> usr/bin` (usrmerge): `/bin/../usr/bin/sh` is `ENOENT` there (`/usr/usr/…`),
rifty runs it (`/bin` a real directory in `MACHINE_DIRS`); same on main.

Open: which FHS directories the machine presents (and whether `/bin`, `/usr/bin` then become
store-visible directories, consistent with the lookup's `MACHINE_DIRS`).

Kill condition: the machine presents them — the declared row turns to Node's answer.

Owner: kernel (machine image). Trigger: a program or script naming such a path. Compat: ⚠️.

Dedup (2026-12-10): «system dir», «/etc», «FHS», «machine» in titles, `code:` and traps: none.

## Challenge

challenge: 2026-12-10 — none (finding capture; README §Challenge)
