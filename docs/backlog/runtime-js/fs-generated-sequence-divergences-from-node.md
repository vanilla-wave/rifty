---
area: runtime-js
status: draft
title: rifty's fs diverges from Node in rename, cpSync and copyFileSync codes and outcomes, with two silent successes
created: 2026-11-25
why: A seeded generator of fs call sequences (template probe G) finds rifty's `fs` — no template involved — giving other error codes than `node:fs`, and in two calls succeeding where Node throws: a silent difference a model's program can rely on.
sources: [docs/backlog/distribution/reference/isolate-host-sandbox-template-probes/gen.mjs, docs/backlog/distribution/reference/isolate-host-sandbox-template-probes/gen.out.txt]
code: [packages/runtime-js/src/builtins/fs.ts, packages/vfs/src/memory-backend.ts]
---

## Context

Found mid-task by the template goal's generator (`gen.mjs`, 2026-11-25, Node v24.16.0, macOS
arm64): random sequences of `mkdir`, write, `rm`, `rename`, `cpSync`, `copyFileSync`, `utimes`,
read, `readdir` and `stat` over a 6-file tree, run by rifty's flat `MemoryFsSync` (no template)
and by `node:fs` over a real directory; a 300-sequence sample through rifty's guest `fs` in a fresh
isolate against `node` running the same program (`gen.out.txt`: 145/300 equal — `stat` without `atime`/`ctime`, and without `nlink` on macOS; 18
not compared, Node aborted; every other difference is there without a template too).

Minimal calls (Node v24.16.0 verified 2026-11-25; rifty from `gen.out.txt` and the code):

- **Silent success** — `fs.renameSync('/missing', '/missing')`: rifty returns, Node throws
  `ENOENT`. Cause: `MemoryBackend.rename` returns early on `src === dst` before checking that
  `src` exists (`memory-backend.ts` `rename`, `if (s === d) return;`).
- **Silent success** — `fs.cpSync('/f.txt', '/f.txt')` (a file onto itself): rifty copies, Node
  throws `ERR_FS_CP_EINVAL`. (A directory copied into its own subtree is refused by rifty too, but
  with `EINVAL`, not Node's `ERR_FS_CP_EINVAL`.)
- `cpSync('d', 'd/sub', { recursive: true, filter })` (into its own subtree, an edge option; unit «fd writes
  and cp as Node», 2026-12-01, Node v24.16.0 vs in-process): rifty `RangeError: Maximum call stack size
  exceeded` after copying, Node `ERR_FS_CP_EINVAL` at once.
- `copyFileSync` of a directory on macOS: rifty `EISDIR`, Node `ENOTSUP` (`ENOENT` when the destination's
  parent is missing).
  On Linux (Node v24.16.0, 2026-12-12), fresh `d/` and `f=keep` per mode, `copyFileSync('d','f',mode)`
  with modes 0, 2, 4, 6 throws `EISDIR` and removes `f`. Both rifty stores on main `92efd5ea6`
  and PR #771 return `EISDIR` and keep `f`. Odd modes give `EEXIST` with `f` intact on all three.
- `cpSync(..., { recursive: true })`: a file inside the source tree landing on a
  directory of the destination (the top-level type mismatches match Node since PR #733): rifty `EISDIR`, Node `ENOTSUP` (both after copying the entries
  before it).
- `renameSync` of a directory into its own subtree whose parent is a file or missing
  (`rename('/a', '/a/x/y')`): rifty `EINVAL`, Node `ENOTDIR` / `ENOENT` (Node's `EINVAL` only when
  that parent is a directory).
- **rifty throws where Node succeeds** — `cpSync('/a/x', '/m/n', { recursive: true })` with the
  destination's parent missing: rifty `ENOENT`, Node creates the parents (69 × at the `FsSync`
  level, 10 × in the guest sample).
  The same for a single file, no option (`cpSync('s', 'm/n/d')`, isolate guest vs Node v24.16.0, 2026-12-06): rifty
  `ENOENT … copyfile 'm/n/d'`, Node creates the parents and copies.
- **Silent success** — `cpSync(src, dst, 'nope')` and `cpSync(src, dst, { mode: -1 })` (isolate guest vs Node v24.16.0,
  2026-12-06): rifty copies, Node throws `ERR_INVALID_ARG_TYPE` (options of type object) / `ERR_OUT_OF_RANGE` (`mode` 0–7).
- `cpSync('f', 'missing/', { force: false, errorOnExist: true })` (Node v24.16.0 vs in-process, 2026-12-11):
  Node throws `ERR_FS_CP_EEXIST` with `errno: 17`, `syscall: 'cp'`, `path: 'missing/'`; rifty omits `errno`/`syscall` and reports the resolved absolute path (`/work/missing`) in `path` and message (both leave `missing/` created).
- At the `FsSync` level a non-recursive `rm` of a directory is `ENOTEMPTY` (Node's `fs.rmSync`:
  `ERR_FS_EISDIR`); the guest's `fs.rmSync` maps it (absent from the guest sample) — interface,
  not observable.
- Directory times: rifty bumps a directory's mtime when a file in it is overwritten
  (`MemoryBackend.writeFile`, `parentNode.mtime = Date.now()`); Node does not.
- Directory `nlink`: rifty counts subdirectories (as Linux); Node on macOS APFS counts every entry
  — platform-dependent, not a rifty defect on Linux.

Not rifty's: `fs.cpSync('src', 'dst', { recursive: true })` with `src/lib` a directory and
`dst/lib` a file aborts Node v24.16.0 itself (`libc++abi: … filesystem_error: … create_directory:
File exists`, exit 134, macOS arm64, 2026-11-25) — a Node bug, also in v22.23.0 and v24.5.0; v22.16.0
throws `ENOTDIR` (a regression between 22.16 and 22.23; checked 2026-11-25 with nvm builds); the
generator's oracle runs in a child process and counts these sequences as not compared. No matching upstream issue found (web
search, 2026-11-25); not filed — filing is publishing, the user's call.

Coupling with the template layer (ADR-0572 §2, PR #517): its layered FS must look into every directory a `cpSync`
writes (its marks say where); an overwritten file is told by its bytes' reference, not by times, so fixing the overwrite mtime bump above
loses none. Its generator compares the trees rebuilt from the wire.

Route: `rifty-fix` — the two silent successes first (failing parity case against live Node,
then the fix), the codes after. Owner: runtime-js (fs).

## Challenge

challenge: 2026-11-25 — none yet (mid-task finding capture, `rifty-to-backlog`)
