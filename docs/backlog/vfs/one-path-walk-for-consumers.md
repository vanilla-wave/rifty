---
area: vfs
status: draft
title: Syscall-level operations on the vfs link view that take an `AskedPath` (create, unlink, rmdir, rename, lookup), then the shell's commands on them
created: 2026-12-09
why: "The path string is read once (vfs `askedPath`, PR one-path-walk), but what a syscall does with `slashed`/`name` is still stated per consumer: the shell, moved onto `askedPath` alone, had to restate four `node:fs` rules (a scratch put `rm`, `rm -r`, `>` on it: 49/49 cells to bash's answer). Each restatement is where the next consumer drops one — shell `rm f/` deletes `f`, the sandbox's create misses a link body naming a directory"
sources: [PR-733, PR-757, ADR-0596]
code: [packages/vfs/src/links.ts, packages/vfs/src/path.ts, packages/runtime-js/src/builtins/fs-path.ts, packages/runtime-js/src/builtins/fs-entry-ops.ts, packages/runtime-js/src/builtins/fs-cp.ts, packages/isolate-host/src/sandbox.ts, packages/shell/src/shell.ts, packages/shell/src/commands/_shared.ts, packages/shell/src/commands/rm.ts, packages/shell/src/commands/mv.ts, packages/shell/src/commands/cp.ts, packages/shell/src/commands/touch.ts, packages/shell/src/commands/ls.ts, packages/shell/src/commands/realpath.ts, packages/shell/src/command-resolver.ts, packages/shell/src/commands/env.ts, packages/shell/src/executable-file.ts, packages/runtime-js/src/internal/node-entry-path.ts]
---

## Context

Linux decides what a path asks for in one place, the kernel's walk (path_resolution(7)), and what
a call does with it in that call (`open(O_CREAT)`, `unlink`, `rmdir`, `rename`, `execve`). In rifty
the first half is vfs's since PR one-path-walk (#757): `askedPath(raw, cwd)` reads the string once
(`entry`, `path`, `slashed`, `name`; `''` is `ENOENT`), the link view (`LinkResolvingFsSync`)
follows its links under one 40-link budget. The second half is still each consumer's.

### The unit

Operations on the link view taking an `AskedPath`, each stating its syscall's answers once:

- `create(asked, …)` — `open(O_CREAT)`: slashed, final `.`/`..`, the root, a final link whose body
  names a directory → `EISDIR` once the walk to the directory holds (subsumes runtime-js
  `slashedCreate`/`refusingLinkBodyCreate`, the view's `refuseDirectoryCreate`, `landing`'s
  `target: null`, the root mapping in the view's `writeFileSync`);
- `unlink(asked)` — slashed: the final link unfollowed, a directory `EISDIR`, else `ENOTDIR`;
- `rmdir(asked)` — root `EBUSY`, `.` `EINVAL`, `..` `ENOTEMPTY`, a slashed link `ENOTDIR`;
- `rename(from, to)` — the root either side `EBUSY`;
- `lookup(asked, follow)` — `followedPath`/`slashedDir`; execve's (a final link followed, a slashed
  non-directory `ENOTDIR`). The `spawn`/`execFile` lookup stands on it only once this machine's
  program directories are entries of the view: `kernel/machine-system-directories` (its cells).

Consumers keep only their own algorithms on top: Node's rimraf/`remove_all` and cp (libstdc++),
GNU options and diagnostics, `mkdir -p`.

### Rules stated twice today (scratch, PR #757 review)

A scratch on PR #757's head put the shell's `rm`, `rm -r` and `>` on `askedPath` and the view as
they are; to reach bash it had to restate:

| Rule | Shell (scratch) | Already in runtime-js |
|---|---|---|
| slashed create: walk the parent as a directory, then `EISDIR` | `shell.ts:962` | `fs-path.ts:59` (`slashedCreate`) |
| `unlink(2)` slashed: final link unfollowed, a non-directory `ENOTDIR` | `rm.ts:54` | `fs-entry-ops.ts:120` (`unlinkSync`) |
| `unlink(2)` of a directory: `EISDIR` | `rm.ts:64` | `fs-entry-ops.ts:124` |
| recursive removal through a slashed directory link: children go, then the final removal `ENOTDIR` | `rm.ts:57` | `fs-entry-ops.ts:274`, `:286` (and the sandbox's `rm`, `sandbox.ts:508`) |

GNU's refusal of `rm -r .`/`..` is coreutils policy, not a restatement. The scratch's core (shell
`>` and `rm`, PR #757 head `33f4c84b6`):

```ts
// shell.ts, redirect
const asked = askedPath(redirectTo.path, this._cwd);
const path = asked.path;
if (asked.slashed) {                                  // = slashedCreate
  const parent = asked.entry.slice(0, asked.entry.lastIndexOf('/')) || '/';
  fs.statSync(`${parent}/.`);
  throw new VfsError('EISDIR', path);
}
// rm.ts
const targets = paths.map((path) => ({ path, asked: askedPath(path, ctx.cwd) }));
const own = fs.lstatSync(asked.entry);
if (recursive && (asked.name === '.' || asked.name === '..') && own.isDirectory) {
  ctx.stderr.write(`rm: refusing to remove '.' or '..' directory: skipping '${path}'\n`);
}
if (asked.slashed && own.isSymbolicLink) {             // = unlinkSync / removeAll
  if (!recursive && fs.statSyncOrNull(asked.path)?.isDirectory) throw new VfsError('EISDIR', asked.entry);
  if (recursive && fs.statSyncOrNull(asked.path)?.isDirectory)
    for (const entry of fs.readdirSync(asked.path))
      fs.rmSync(`${asked.path}/${entry.name}`, { recursive: true });
  throw new VfsError('ENOTDIR', asked.entry);
}
if (asked.slashed && !own.isDirectory) throw new VfsError('ENOTDIR', asked.entry);
if (own.isDirectory && !recursive) throw new VfsError('EISDIR', asked.entry);
fs.rmSync(asked.entry, { recursive, force });
```

Acceptance for the unit: shell `rm`, `rm -r` and `>` on the operations with no rule restated in the
shell, their 49 declared cells of `links-trailing-slash.test.ts` at bash's answer (the scratch's
result: 49/49, 72/72 of their cells; no regression), and runtime-js's and the sandbox's copies of
those rules gone.

### Declared rows the unit turns (pinned both ways; a fix reds its row)

| Consumer | Cells | Row | Main |
|---|---|---|---|
| shell commands acting on the name: `>`, `>>`, `touch`, `rm`, `rm -r`, `mv` (from/to), `cp` (from/to), `ls`, `realpath` (`commands/_shared.ts` `readPath` = vfs `walkPath`, which drops a final `.` and a trailing `/`) | 156 / 456 | `packages/shell/tests/links-trailing-slash.test.ts` over GNU bash 5.2.21, coreutils 9.4 (`fixtures/links-trailing-slash/linux.json`; rifty's `rifty-declared.json`) | 48 off before PR #733 too; 108 link cells |
| sandbox `writeFile` (create): link `fs → file/`, `ds → ghost/`, `root → /`; the root `/`, `/.`, `/..` — Node `EISDIR`; sandbox `ENOTDIR`, `ENOENT`, `EINVAL` ×4 | 6 | `packages/isolate-host/tests/sandbox-create-remove-declared.test.ts` | same |
| sandbox `remove` of a final `..` (`L/..`, `deep/sub/..`): Node's `remove_all` empties `deep`, which stays; the sandbox removes `deep` | 2 | same file | same |
| `rename` with the root either side (`/`, `/.`, `/..`, `//`): Node `EBUSY`, rifty's stores `EINVAL` | 8 | `tools/node-parity-runner/cases/fs/rename-root-declared.test.ts` | same |
| `cpSync(dir, '', {recursive})`: Node's native cp takes the empty dest as libstdc++ (`EINVAL`, `cp`); rifty the walk's `ENOENT` (`copyfile`) — cp's own algebra | 1 | `tools/node-parity-runner/cases/fs/cp-empty-dest-declared.test.ts` (the matrix's skipped `"" cpTo`) | main copied into the cwd |

Of the shell's 156: 117 succeed where bash refuses (the demand dropped), 34 refuse with another
error text, 3 (`rm -r` of a link to a directory) leave another tree, 2 (`realpath dangling/`,
`realpath nothere/`) fail where bash prints the path. Shell readers and walkers (`cat`, `head`,
`tail`, `wc`, `grep`, `<`, `find`, `grep -r`) answer as bash. Compat ⚠️: `docs/public/compat/shell.md`.

### Other consumers that still cut a path (none measured)

- shell program lookups with a `/` in the name: `command-resolver.ts` (a command `dir/../prog`),
  `commands/env.ts` (`env dir/../prog`), `executable-file.ts` (`#!/usr/bin/env dir/../prog`) and
  `pathDirectories` (a `PATH` entry with `..` after a link): `normalizePath` cuts a `..` after a link
  by name; `pathDirectories` also feeds `spawn`/`execFile`'s bare-name search;
- child `cwd` option (`runtime-js/src/internal/node-entry-path.ts` `buildChildExecutionPlan`):
  `normalizePath` cuts a `..` after a link by name (`process.chdir` walks the view already);
- `walkPath` users outside the shell commands: `shell/src/language-service.ts` (completion dir),
  `workbench/src/glue/package-mutation-executor.ts`.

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
- `rename(2)` of a path whose final component is `.` or `..` must fail `EBUSY` (kernel rule,
  owned by the vfs syscall-operations unit `t3/vfs-syscall-operations`). Measured live (coreutils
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
- Trailing `/` or `/.` on a symlink to a directory as `cp -r` / `mv` source loses data today because
  `walkPath` strips the trailing `/` / `/.`, acting on the symlink itself instead of the directory
  (measured live against GNU coreutils 9.4, `LC_ALL=C`, same on `main` and PR #773):
  - `cp -r p/. f` (`p@.`, `f="f"`): GNU exit 1 `cannot overwrite non-directory 'f' with directory 'p/.'` (`f` kept); rifty exit 0, replaces `f` with `f@.` (`"f"` lost).
  - `mv p/. f` (`p@.`, `f="f"`): GNU exit 1 (`f` and `p` kept); rifty exit 0, replaces `f` with `f@.` and removes `p` (`"f"` lost).
  - `cp -r ld/ f` (`ld@d`, `f="f"`): GNU exit 1 (`f` kept); rifty exit 0, replaces `f` with `f@d` (`"f"` lost).
  - `mv ld/ f` (`ld@d`, `f="f"`): GNU exit 1 (`f` and `ld` kept); rifty exit 0, replaces `f` with `f@d` and removes `ld` (`"f"` lost).
  - Nested-jail dir-symlink dimension (`pself/` `@.`, `pparent/` `@..`, `psib/` `@sibdir` × `f`, `q/pself`, `d` under `cp -r` / `mv`): 18 cells differ (14 data-losing where rifty overwrites `f`/`q/pself` or moves the symlink away while GNU refuses).
  Declared `DATA-LOSS` rows: `packages/shell/tests/cp-mv-same-entry-declared.test.ts`.

Direction: the unit, then each shell member on it, cutting nothing; `walkPath` then has no user
left and goes.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
