---
area: runtime-js
status: draft
title: A removed or renamed cwd stays walkable in Node (held directory) but not in rifty (a path)
created: 2026-12-09
why: "rifty's cwd is a path string; Linux holds the cwd's directory, so after it is removed Node still walks from it (`stat('.')`, `mkdir('../n')`) and `process.cwd()` throws ENOENT, after it is renamed `process.cwd()` is the new name — rifty answers from the stale name"
sources: [tools/node-parity-runner/cases/fs/link-walk-cwd-declared.test.ts, tools/node-parity-runner/cases/fs/link-walk-cwd.case.ts]
code: [packages/runtime-js/src/builtins/process-chdir.ts, packages/runtime-js/src/builtins/process.ts, packages/runtime-js/src/builtins/fs-path.ts]
---

## Context

Found by PR #733's matrix axis "relative paths, the cwd reached through a link". Node v24.16.0
(linux), cwd `w/a`, `fs.rmSync('..', {recursive: true, force: true})` from inside:

| Step | Node | rifty |
|---|---|---|
| `rm -rf ..` | `ENOTEMPTY`, syscall `rm`, path `..`; afterwards `w` holds only `n` | ok (afterwards `w` is `[]`) |
| `process.cwd()` | throws `ENOENT`, syscall `uv_cwd` | `'<root>/w/a'` (stale) |
| `fs.statSync('.')` | a directory (the held, removed one) | `ENOENT` |
| `fs.mkdirSync('../n')` | ok (`w/n` made: the removed dir's parent still walked) | `ENOENT` |

Renamed (cwd `w/a`, `fs.renameSync('<root>/w/a', '<root>/w/b')`): Node's `process.cwd()` is
`'<root>/w/b'` and `writeFileSync('x')`/`readdirSync('.')` act in `w/b`; rifty returns `'<root>/w/a'`
and both `ENOENT`.

Pinned both ways in `link-walk-cwd-declared.test.ts` (both); the 12 matrix cells `* * .. rmRf` are
skipped in `link-walk-cwd.case.ts` for it. compat ⚠️: `docs/public/compat/process.md`.

Today the cwd is kept as a path (`process-chdir.ts`); whether the VFS can identify a directory
no name reaches is unverified. Open question: does a held-directory identity belong in the VFS;
no user program is known to meet a removed or renamed cwd.
