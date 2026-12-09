---
area: runtime-js
status: draft
title: fs calls on an empty path, and WASI unlink on a trailing slash, do not give Node's errors
created: 2026-11-30
why: `fs.promises.readFile('')` is EISDIR where Node gives ENOENT, and a WASI guest's `unlink('dl/')` removes the link where Node refuses; a program relying on those errors is misled
sources: [PR-494, PR-733]
code: [packages/runtime-js/src/builtins/fs.ts, packages/runtime-js/src/builtins/fs-path.ts, packages/runtime-wasi/src/syscalls/path-resolve.ts]
---

## Context

Found by review round 3 of PR #494 (main `e7bdee0f3`). The trailing-slash and final-`.` rows it also
held (`f/`, `d/`, a final link: `fl/`, `dl/`, `dang/`, every call) went to Node's answers in PR #733
(re-measured at its head: every `f/`, `d/`, `f/.`, `d/.` row and the 18-call link case equal). Left,
`fs.promises`, file `f` holds `old` (unchanged in every row), read / write outcome, Node v24.16.0:

| path | flag | Node | rifty (PR #733 head) |
|---|---|---|---|
| `""` | `r` | ENOENT / ENOENT | EISDIR / EBADF |
| `""` | `w` | ENOENT / ENOENT | EISDIR / EISDIR |
| `""` | `wx` | ENOENT / ENOENT | EEXIST / EEXIST |

Visible with an abort (declared here): `readFile('')` aborted in the tick of the call gives
`ABORT_ERR`; Node gives `ENOENT` (its open failed first). `readFile('f/')` now matches (ENOTDIR).

WASI (PR #733 review round 2, live `node:wasi` 24.16.0, not re-measured since): `path_unlink_file('dl/')`
with `dl -> dir` is `ENOTDIR` (54) and keeps the link; rifty removes it (0). No row yet: the
`path-uvwasi.test.ts` harness has no unlink op.

Owner: runtime-js fs (`""`), runtime-wasi (`dl/`). Trigger: a program relying on one of these
errors. Compat: none yet.

Dedup (2026-11-30): «trailing slash», «empty path» in titles, `code:` and traps: no item.

## Challenge

challenge: 2026-11-30 — none (finding capture; README §Challenge)
