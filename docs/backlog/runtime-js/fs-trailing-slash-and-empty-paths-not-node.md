---
area: runtime-js
status: draft
title: WASI unlink on a trailing slash does not give Node's error
created: 2026-11-30
why: a WASI guest's `unlink('dl/')` removes the link where Node refuses; a program relying on that error is misled
sources: [PR-494, PR-733]
code: [packages/runtime-wasi/src/syscalls/path-resolve.ts]
---

## Context

Found by review round 3 of PR #494 (main `e7bdee0f3`). Its trailing-slash rows went to Node's
answers in PR #733, its empty-path rows (`fs.promises` `readFile`/`writeFile('')`: `ENOENT`) in PR
one-path-walk (vfs `askedPath`: the empty path is `ENOENT` for every call; parity
`fs/link-walk-matrix` `missing ""` rows). Left:

WASI (PR #733 review round 2, live `node:wasi` 24.16.0, not re-measured since): `path_unlink_file('dl/')`
with `dl -> dir` is `ENOTDIR` (54) and keeps the link; rifty removes it (0). No row yet: the
`path-uvwasi.test.ts` harness has no unlink op.

Owner: runtime-wasi (`dl/`). Trigger: a program relying on this error. Compat: none yet.

Dedup (2026-11-30): «trailing slash», «empty path» in titles, `code:` and traps: no item.

## Challenge

challenge: 2026-11-30 — none (finding capture; README §Challenge)
