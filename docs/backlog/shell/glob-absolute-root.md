---
area: shell
status: draft
title: An absolute single-segment glob (`/*`, `$UNSET/*`) expands from the cwd instead of `/`
created: 2026-12-11
why: "`expandGlob` splits `/*` at slash index 0 into `prefix = ''`, then resolves `prefix === '' ? '.' : prefix` — so `echo /*` lists the cwd and unquoted `rm -rf $UNSET/*` deletes every entry in the cwd instead of matching `/`"
sources: [packages/shell/tests/empty-operand-declared.test.ts, docs/public/compat/shell.md]
code: [packages/shell/src/shell.ts]
---

## Context

Found during PR #765 (`t3/shell-empty-operand`) round 1/2. Same on `main`.
In `packages/shell/src/shell.ts` (`expandGlob`, lines 1022–1046):
- For `word = '/*'`, `slash = word.lastIndexOf('/')` is `0`, `prefix = word.slice(0, 0) = ''`, and `dir = resolve(this._cwd, prefix === '' ? '.' : prefix)` resolves `.` (the cwd) instead of `/`.
- Every matched entry is also emitted without its leading `/` (`prefix === '' ? entry.name : ...`), so `/*` expands to `d f l` (cwd entries) instead of `/t` (root entries).

Measured live (bash 5.2.21, coreutils 9.4, `LC_ALL=C`, cwd `/t` holding `d/ d/g="g" f="f" l@f`):
- `echo /*`: bash prints `/…` (root entries); rifty prints `d f l\n` (cwd entries).
- `rm -rf /*` and `rm -rf $UNSET/*` (GNU measured inside an isolated `unshare -Urm` pure tmpfs chroot — NEVER run recursive `rm` on `/` or `/*` outside an isolated root on host or CI):
  - GNU: exit `0`, stdout `""`, stderr `""`, removes root entries (`/t` becomes `GONE`).
  - rifty: exit `0`, stdout `""`, stderr `""`, empties `/t` (`tree: ""`, `/t` survives), declaring `rm` intents on `/t/d`, `/t/f`, `/t/l`.

Declared cells: `rm -rf /*` and `rm -rf $UNSET/*` in `packages/shell/tests/empty-operand-declared.test.ts` (GNU pinned from isolated chroot).

Safety rule for whoever implements this unit: no test, reviewer, or probe may execute recursive `rm` with `/` or `/*` against the host or CI runner's real root — pin the GNU column with provenance or run inside an isolated chroot.

Owner: shell. Trigger: any unquoted glob whose only `/` is at index 0 (`/*`, `/?`, `/[a-z]*`, `$UNSET/*`). Compat: ⚠️ `docs/public/compat/shell.md`.

Dedup (2026-12-11): `shell/glob-expansion` (stale — predated single-segment glob implementation, refreshed to point here); `shell/redirect-target-glob-and-quote-handling` (redirect targets only); `shell/escaped-glob-quoting` (backslash escapes); traps: none.
