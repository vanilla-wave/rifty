---
area: runtime-js
status: draft
title: fs calls on a path with a trailing slash, or on an empty path, do not give Node's errors
created: 2026-11-30
why: `fs.promises.writeFile('f/', …)` over a file writes the file where Node fails, and `readFile('f/')` reads it; a program relying on ENOTDIR/EISDIR/ENOENT is misled
sources: [PR-494]
code: [packages/runtime-js/src/builtins/fs.ts, packages/runtime-js/src/builtins/fs-path.ts, packages/runtime-wasi/src/syscalls/path-resolve.ts]
---

## Context

Found by review round 3 of PR #494, measured in-process by the reviewer, main `e7bdee0f3` and head
`83543c60c` equal on every row (so older than `signal`). File `f` holds `old`, `d` is a directory;
each cell read / write outcome, `fs.promises`:

| path | flag | Node v24.16.0 | rifty |
|---|---|---|---|
| `f/` | `r` | ENOTDIR / ENOTDIR | ok / EBADF |
| `f/` | `w` | EISDIR / EISDIR | EBADF / ok, the file holds the data |
| `f/` | `wx` | EISDIR / EISDIR | EEXIST / EEXIST |
| `d/` | `r` | EISDIR / EBADF | EISDIR / EBADF |
| `d/` | `w` | EISDIR / EISDIR | EISDIR / EISDIR |
| `d/` | `wx` | EISDIR / EISDIR | EEXIST / EEXIST |
| `""` | `r` | ENOENT / ENOENT | EISDIR / EBADF |
| `""` | `w` | ENOENT / ENOENT | EISDIR / EINVAL |
| `""` | `wx` | ENOENT / ENOENT | EEXIST / EEXIST |

Visible with an abort (declared here): `readFile('')` and `readFile('f/')` aborted in the tick of the
call give `ABORT_ERR`; Node gives `ENOENT` and `ENOTDIR` (its open failed first). All 360 differing rows
of the review's 1944-row abort matrix are on these three targets.

Links (ADR-0596; review of PR #733, Node v24.16.0 vs rifty head `3298bd066`): a trailing `/`
follows a final link and demands a directory (path_resolution(7)); rifty strips it in
`resolvePath`, so the link itself is acted on. `fl -> file`, `dl -> dir`, `dang -> nowhere`:

| call | Node | rifty |
|---|---|---|
| `stat`/`lstat`/`access`/`readFile`/`open`/`chmod` `fl/` (and `file/`) | ENOTDIR | as `fl` |
| `readlink('fl/')`, `readlink('dl/')`, `readlink('dang/')` | ENOTDIR, EINVAL, ENOENT | the target |
| `unlink`/`rename` `fl/`, `dl/`, `dang/` | ENOTDIR, link stays | ok, the link removed/moved |
| `rm('dl/')` | ERR_FS_EISDIR | ok, the link removed |
| `rm('dl/', {recursive})` | ENOTDIR after emptying `dir` | ok, the link removed, `dir` kept |
| `writeFile` `fl/`, `dang/`, `none/` | EISDIR | ok (writes `file`, creates `nowhere`, `none`) |
| `symlink('file', 'none/')` | ENOENT | ok |

Case (all six names × 18 calls): `docs/backlog/runtime-js/reference/trailing-slash-links.case.ts`.

WASI too (PR #733 review round 2, live `node:wasi` 24.16.0): `path_unlink_file('dl/')` with
`dl -> dir` is `ENOTDIR` (54) and keeps the link; rifty removes it (0). Reproduce: a row in
`packages/runtime-wasi/src/syscalls/path-uvwasi.test.ts`.

Owner: runtime-js fs. Trigger: a program relying on one of these errors. Compat: none yet.

Dedup (2026-11-30): «trailing slash», «empty path» in titles, `code:` and traps: no item.

## Challenge

challenge: 2026-11-30 — none (finding capture; README §Challenge)
