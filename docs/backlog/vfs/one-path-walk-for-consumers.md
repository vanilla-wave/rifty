---
area: vfs
status: draft
title: The shell's commands acting on a name on the vfs link view's syscall operations (`create`, `unlink`, `rmdir`, `rename`, `lookup`)
created: 2026-12-09
why: "vfs states each syscall's answers on an `AskedPath` once (PR vfs-syscall-operations: `node:fs` and the sandbox on them); the shell still cuts paths with `walkPath` and drops the demand a trailing `/` or final `.` makes — shell `rm f/` deletes `f`, `echo x > dangling/` creates the target (156 of 456 cells declared)"
sources: [PR-733, PR-757, PR-vfs-syscall-operations, ADR-0596]
code: [packages/vfs/src/links.ts, packages/vfs/src/path.ts, packages/shell/src/shell.ts, packages/shell/src/commands/_shared.ts, packages/shell/src/commands/rm.ts, packages/shell/src/commands/mv.ts, packages/shell/src/commands/cp.ts, packages/shell/src/commands/touch.ts, packages/shell/src/commands/ls.ts, packages/shell/src/commands/realpath.ts, packages/shell/src/command-resolver.ts, packages/shell/src/commands/env.ts, packages/shell/src/executable-file.ts, packages/runtime-js/src/internal/node-entry-path.ts]
---

## Context

Linux decides what a path asks for in one place, the kernel's walk (path_resolution(7)), and what
a call does with it in that call. In rifty both halves are vfs's: `askedPath(raw, cwd)` reads the
string once (PR #757), and the link view's operations state each syscall's answers on it once —
`create(asked, call, exclusive?)` (`open(O_CREAT)`), `unlink`, `rmdir`, `rename(from, to)`,
`lookup(asked, follow)`, `makeParents` (`mkdir -p dirname`). `node:fs` and the sandbox run on them
(PR vfs-syscall-operations). The shell does not: its commands acting on a name read the operand with
`walkPath` (`commands/_shared.ts` `resolve`/`readPath`), which drops a trailing `/` and a final `.`.

### The unit

Each shell member acting on a name on the operations, cutting nothing; GNU's own policy and
diagnostics stay the shell's (refusal of a directory without `-r`, of `rm -r .`/`..`, fts's removal
order — a failed stat leaves the name to the removal — and the strerror text). Then `walkPath` has
no user left and goes.

Acceptance measured for `rm`, `rm -r`, `>` (scratch on PR vfs-syscall-operations, not pushed:
`rm` = `lookup` → GNU's refusals → a directory's entries then `rmdir`, else `unlink`; `>` =
`create(asked, writeFileSync)`, the error's strerror text): their 49 declared cells at bash's
answer, 0 of their other cells moved, no vfs rule restated in the shell. `>>` shares `>`'s create
path for a missing name: 18 of its 24 declared cells turn with it.

### Declared rows the unit turns (pinned both ways; a fix reds its row)

| Consumer | Cells | Row |
|---|---|---|
| shell commands acting on the name: `>` 24, `>>` 24, `touch` 12, `rm` 11, `rm -r` 14, `mv` from 21 / to 15, `cp` from 6 / to 15, `ls` 8, `realpath` 6 | 156 / 456 | `packages/shell/tests/links-trailing-slash.test.ts` over GNU bash 5.2.21, coreutils 9.4 (`fixtures/links-trailing-slash/linux.json`; rifty's `rifty-declared.json`) |
| Additional redirects through links to `f/` or `ghost/` (`>`, `>>`) | 8 / 12 | `LINK_BODY_REDIRECTS` in the same test. The four `L/.` rows already match bash. |
| `cpSync(dir, '', {recursive})`: Node's native cp takes the empty dest as libstdc++ (`EINVAL`, `cp`); rifty the walk's `ENOENT` (`copyfile`) — cp's own algebra | 1 | `tools/node-parity-runner/cases/fs/cp-empty-dest-declared.test.ts` |

Of the shell's 156: 117 succeed where bash refuses (the demand dropped), 34 refuse with another
error text, 3 (`rm -r` of a link to a directory) leave another tree, 2 (`realpath dangling/`,
`realpath nothere/`) fail where bash prints the path. Compat ⚠️: `docs/public/compat/shell.md`.

### A final `.`/`..` operand (measured, not yet a test)

`node:fs` answers as Node v24.16.0 for every operation × `. ./ .. ../ d/. d/./ d/.. d/../`
(`tools/node-parity-runner/cases/fs/dot-operands.case.ts`, 72 cells; Node's on main too). The shell
against bash 5.2.21/coreutils 9.4, cwd `c` holding `d/` and `f` (scratch, 104 cells: `mv`/`rmdir`/
`rm`/`rm -r`/`rm -rf`/`>`/`touch`/`mkdir`/`ln -s`/`ln`/`cp`): 54 differ —
- `mv X x`, X a dot shape (8): bash `EBUSY`; rifty `EINVAL` (`.`, `./`), no strerror (`..` shapes),
  and `mv d/. x` / `mv d/./ x` move `d` to `x` — `rename`'s rule, the unit's;
- `mv d d/.`, `mv d d/./` (2): bash "subdirectory of itself", no strerror; rifty adds `EINVAL`;
- `mv f|d .|./|d/..|d/../`, `cp f .|./|d/..|d/../` (12): bash "are the same file", rifty exit 0 (a
  no-op) — coreutils' own same-file refusal, the shell's policy;
- `echo z > X` (8): both `EISDIR`; rifty's text is `redirect write failed: …: EISDIR` in place of
  strerror's "Is a directory" — the scratch's `>` turns them;
- `rmdir X`, `ln -s f X`, `ln f X` (24): the shell has no `rmdir` or `ln` (command not found) —
  outside the unit, not in `docs/public/compat/shell.md`.

### libstdc++ `remove_all` stated per consumer

`node:fs` `rm` (`runtime-js/src/builtins/fs-entry-ops.ts` `removeAll`), the sandbox's `remove`
(`isolate-host/src/sandbox.ts`) and the scratch's `rm -r` each walk the same algorithm on the
operations: a directory's entries removed where it is, then `remove(3)` of the name. Consumers'
algorithm by the unit's split, but three copies of one: a `removeAll(asked)` on the view would
leave each consumer its policy only. Decide with the shell's `rm -r`.

On fresh in-memory trees holding `/t` (2026-12-12), guest `fs.rmSync` with `recursive: true`
on `/.` or `/..` empties the virtual root and returns success on both MemoryFsSync and
LayeredFsSync. `removed` reads `entry` (`/`), losing `name`. No direct Node oracle for these
two calls. Never exercise them against a host root. Sandbox `remove` has its own contract
on main `92efd5ea6`. Root-only spellings succeed and empty the virtual root
(`sandbox-create-remove.test.ts`).

### Shell moves through the string-based `renameSync`

Two store differences on main `92efd5ea6` and this branch (2026-12-12, cwd `/t`).
Move `mv` to the view's `rename(from, to)` with GNU diagnostic order.

- `d/g=G`, `d/up → ..`, `mv d d/up/moved` — MemoryFsSync returns `EINVAL` and leaves
  `d` intact. LayeredFsSync moves it to `/t/moved`, preserving `g` and `up`.
- `loop → loop`, `mv missing loop/x` — MemoryFsSync reports `ENOENT` (cannot stat),
  LayeredFsSync `ELOOP` (cannot move). Both leave the tree intact.

### Recursive mkdir through the string-based view

On main `92efd5ea6` and `1314e8b3a`, both stores, fresh `/t` with `alias → new` and `file=F`
per call (2026-12-12). Shell `mkdir -p` and the view's `mkdirSync` with `recursive: true`
return `ENOENT` on `new/../alias`, `new/../file` and `new/../new`, leaving `new` absent.
Linux Node v24.16.0 and guest recursive `mkdirSync` create `new` in all three cases and
report `EEXIST` only for `file`. GNU behavior unmeasured. These callers bypass the sandbox
parent walk. Cover them when moving shell directory creation onto the view's operations.

### Other consumers that still cut a path (none measured)

- shell program lookups with a `/` in the name: `command-resolver.ts` (registered-program
  fallback after a miss, direct file lookup already walks `dir/../prog` physically),
  `commands/env.ts` (`env dir/../prog`), `executable-file.ts` (`#!/usr/bin/env dir/../prog`) and
  `pathDirectories` (a `PATH` entry with `..` after a link): `normalizePath` cuts a `..` after a link
  by name; `pathDirectories` also feeds `spawn`/`execFile`'s bare-name search. The `spawn`/`execFile`
  lookup stands on `lookup` only once this machine's program directories are entries of the view:
  `kernel/machine-system-directories`;
- child `cwd` option (`runtime-js/src/internal/node-entry-path.ts` `buildChildExecutionPlan`):
  `normalizePath` cuts a `..` after a link by name (`process.chdir` walks the view already);
- `walkPath` users outside the shell commands: `shell/src/language-service.ts` (completion dir),
  `workbench/src/glue/package-mutation-executor.ts`;
- the view's string-based `FsSync` methods keep the shell's existing behavior until it moves to
  `create` and `rename`. `writeFileSync` maps a root-only `EINVAL` to `EISDIR`. `renameSync` lets
  `mv` diagnose a missing source before a bad destination (`tests/integration/fs-link-operations.test.ts`).

### Rows outside the unit, found on the way (wrong on main too)

- `fs.mkdtempSync('')`: Node `EINVAL` (`mkdtemp`, path `XXXXX`), rifty creates a directory (cell `mkdtemp` of the declared row below).
- Argument checks after the path (374 matrix cells, 17 + 5 declared rows):
  `runtime-js/fs-argument-checks-before-path`.
- `copyFileSync(src, Buffer)` names the dest as the Buffer object, not its string.
- `cp`'s `filter` returning a Promise: Node awaits it (async `cp`) or throws
  `ERR_INVALID_RETURN_VALUE` (`cpSync`); rifty takes it as true and copies (cp's own algebra).
- A path given as bytes with a NUL: the message shows their text (`'f\x00x'`), Node `inspect`s them
  (`<Buffer 66 00 78>`): `fs/byte-path-nul-message-declared.test.ts`. `watchFile`/`unwatchFile` of a
  non-path (number, `null`, object): a TypeError with no code (Node `ERR_INVALID_ARG_TYPE`); `fs.watch`
  of a missing plain `Uint8Array` names the bytes' text, Node `String(array)`:
  `fs/watch-argument-forms-declared.test.ts`.
- Smaller, same on main: `realpathSync(5 | undefined | {toString})` — Node's JS realpath coerces
  (`p += ''`), rifty `ERR_INVALID_ARG_TYPE`; `getOptions`' message says `Object` (Node `object`);
  `ERR_INVALID_FILE_URL_HOST` says `on a POSIX platform` (Node `on linux`); `watchFile` returns
  `undefined` (Node a `StatWatcher`); `fs.watch` errors carry no `filename`.
- `require('')`: Node `ERR_INVALID_ARG_VALUE`, rifty `MODULE_NOT_FOUND` (runtime-js module loader).
- The view's walk through a link reads paths with guest-replaceable `String.prototype` methods
  (`lastIndexOf` in `dirnameNormalized`, `startsWith`, `split`, `slice`): a guest that replaces one
  breaks `fs.statSync('d/L/')` (Node never reads them); the reading itself no longer calls
  `lastIndexOf` (`fs/string-trapped-read`). Owner: `runtime-js/post-guest-paths-use-replaceable-intrinsics`.
- A realm view's error through a link whose target ends in `/` names the store path with its `/.`
  (`realpath`/`readdir`/`writeFile` of `/p/lf`, `lf → /home/project/f/`: `ENOTDIR: /p/f/.`), owner
  side only (`node:fs` names the guest's path).
- The view's `rename` refuses a final `.` or `..` with `EBUSY`. Shell `mv` still calls the
  string-based `renameSync` after `walkPath`. Measured live (coreutils
  9.4, `LC_ALL=C`, cwd `/t` holding `d/ d/g="g" f="f" l@f`):
  - `mv . ../x`: GNU exit 1 `mv: cannot move '.' to '../x': Device or resource busy` (unchanged);
    rifty exit 0, moves `/t` to `/x` (cwd `GONE`).
  - `mv .. x`: GNU exit 1 `mv: cannot move '..' to 'x': Device or resource busy`; rifty exit 1
    `mv: cannot move '/t/..' to '/t/x': EBUSY`.
  - `mv d/. x`: GNU exit 1 `mv: cannot move 'd/.' to 'x': Device or resource busy` (unchanged);
    rifty exit 0, moves `d` to `x`.
  - `mv . x`: GNU exit 1 `mv: cannot move '.' to 'x': Device or resource busy`; rifty exit 1
    `mv: cannot move '/t' to '/t/x': Invalid argument`.
  Declared cells (`MV_DOT`): `packages/shell/tests/empty-operand-declared.test.ts`.

Direction: the unit, then each shell member on it, cutting nothing; `walkPath` then has no user
left and goes.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
