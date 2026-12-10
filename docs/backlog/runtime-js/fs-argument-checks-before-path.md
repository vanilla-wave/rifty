---
area: runtime-js
status: draft
title: A `node:fs` member checks its own arguments before the path is read
created: 2026-12-10
why: "Node validates every argument (options, data, mode, flags, dest) before it touches the path; rifty's members read the path first, so a bad option meets the path's error (`ENOENT`, `EINVAL`, `EISDIR`) or none at all: a program relying on Node's `ERR_INVALID_ARG_*` sees another error"
sources: [PR-757]
code: [packages/runtime-js/src/builtins/fs.ts, packages/runtime-js/src/builtins/fs-members.ts, packages/runtime-js/src/builtins/fs-arguments.ts, packages/runtime-js/src/builtins/fs-cp.ts, packages/runtime-js/src/builtins/fs-fd-sync.ts, packages/runtime-js/src/builtins/fs-entry-ops.ts]
---

## Context

Node's members validate their arguments first (`getValidatedPath`, `getOptions`, `validateInteger`,
`stringToFlags` …), then call the syscall. rifty's members read the path (vfs `askedPath` and the
walk) and then check the rest, or never check it. Measured by the generated matrix
`tools/node-parity-runner/cases/fs/path-argument-forms.case.ts` (member × sync/callback/promises ×
path form × content × options, against live Node 24.16.0): 374 of 1884 cells declared in
`path-argument-forms.declared.ts`, in two groups:

- `SAME_AS_MAIN` (341): the answer main gave too;
- `CHANGED_BY_THIS_PR` (33): the empty path with an option Node refuses first. Main acted on the
  cwd (`EISDIR`, `ENOTEMPTY`, ok); PR #757 refuses `''` in the reading (Linux's `ENOENT`).

| Member | Same as main | Changed by PR #757 |
|---|---|---|
| `link` | 72 | 0 |
| `appendFile` | 27 | 9 |
| `open` | 36 | 0 |
| `rename` | 29 | 0 |
| `copyFile` | 26 | 0 |
| `opendir` | 22 | 3 |
| `readFile` | 22 | 0 |
| `rmdir` | 12 | 9 |
| `truncate` | 17 | 3 |
| `cp` | 19 | 0 |
| `mkdtemp` | 17 | 0 |
| `mkdir` | 14 | 3 |
| `writeFile` | 8 | 0 |
| `readdir` | 5 | 3 |
| `utimes` | 5 | 0 |
| `watchFile` | 5 | 0 |
| `readlink` | 1 | 3 |
| `realpath` | 4 | 0 |

Also `fs/empty-path-argument-checks-declared.test.ts` (17 cells: the empty path × a bad argument)
and `fs/watch-argument-forms-declared.test.ts` (`watchFile(123 | null | {})`: no code; `watchFile(5)`
checks the listener first).

Same class, outside the matrix (review round 4 of PR #757, same on main): `fs.watch(f, {signal: {}})`
throws `signal.addEventListener is not a function` after starting its poll (one keepalive leaked;
Node `ERR_INVALID_ARG_TYPE` first), `fs.watch(f, {recursive: 'x'})` is accepted;
`realpathSync.native(p, opts)` reads `opts.encoding` the last time after the walk (Node before).

The fix is in the members' order — each member's own checks before the path is read — not in the
reading: `''` stays `ENOENT` there (234 matrix cells answer as Node since PR #757 that main did not).

Owner: runtime-js. Trigger: a program or test relying on Node's argument errors. Compat: ⚠️ fs.md.

Dedup (2026-12-10): «argument», «validation», «options» in titles, `code:` and traps: none; moved
from `vfs/one-path-walk-for-consumers` «Argument checks after the path».

## Challenge

challenge: 2026-12-10 — none (finding capture; README §Challenge)
