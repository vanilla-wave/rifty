---
area: shell
status: draft
title: cp -r DIR "" merges children into the cwd with per-child intents and -n/-p semantics
created: 2026-12-11
why: "GNU coreutils 9.4 `cp -r d \"\"` merges `d`'s children into the cwd (`copy.c` reads `\"\"` as `.`), but delivering it honestly under `createProjectTerminalNamespace` needs per-child intent planning (never targeting the mount point `cwd`), per-child `-n` no-clobber, and `-p` refusing to chmod the cwd; rifty refuses loudly (`NotImplementedError('shell.cp.empty-dest-directory')`)"
sources: [packages/shell/tests/empty-operand-declared.test.ts, packages/workbench/src/workers/empty-operand-namespace.test.ts, docs/public/compat/shell.md]
code: [packages/shell/src/commands/cp.ts, packages/workbench/src/workers/project-terminal-namespace.ts]
---

## Context

Captured during PR #765 (`t3/shell-empty-operand`) round 2/3. Manager decision (reversible): keep
PR #765 on «the empty operand names nothing» and deliver Option A (per-child directory merge into
`""`) in its own unit.

Measured live (bash 5.2.21, coreutils 9.4, `LC_ALL=C`, cwd `/t` mode `0755`, `d/` mode `0700`
holding `d/g="g"`, pre-existing `g="old\n"`, `f="f"`, `l@f`):

| command | GNU 9.4 | `main` (5b0b9550e, bare & workbench) | rifty PR #765 (bare & workbench) |
|---|---|---|---|
| `cp -r d ""` | exit 0, `g="g"` merged into cwd | exit 1 `cannot copy a directory … into itself`, unchanged | exit 1 `NotImplementedError('shell.cp.empty-dest-directory')`, `intents: []`, unchanged |
| `cp -rn d ""` | exit 0 (+ `-n` warning), keeps `g="old\n"` | exit 0 (skipped `cwd/d` as existing dir; never merged new children) | exit 1 `NotImplementedError('shell.cp.empty-dest-directory')`, `intents: []`, keeps `g="old\n"` |
| `cp -rp d ""` | copies `g`, stderr `cp: preserving permissions for '': No such file or directory`, exit 1, cwd stays `0755` | exit 1 `into itself`, cwd `0755` | exit 1 `NotImplementedError('shell.cp.empty-dest-directory')`, `intents: []`, cwd `0755` |
| `cp -rv d ""` | exit 0, stdout `'d/g' -> 'g'\n`, `g="g"` | exit 1 `into itself`, unchanged | exit 1 `NotImplementedError('shell.cp.empty-dest-directory')`, `intents: []`, unchanged |
| `cp -r . ""` | exit 1 `cp: '.' and '' are the same file`, unchanged | exit 1 `into itself`, unchanged | exit 1 `NotImplementedError('shell.cp.empty-dest-directory')`, `intents: []`, unchanged |

Why a naive `copyNode(fs, src, cwd, st, opts)` fails:
1. Declaring `{ kind: 'copy', sourcePath: src, targetPath: cwd }` hits `EPERM: <mount> is a mount point and cannot be replaced` in `createProjectTerminalNamespace` when cwd is `/home/project` or `/`.
2. `copyNode` does not enforce `opts.noClobber` per child (`cp -rn d ""` clobbers existing `g`).
3. `copyNode` with `opts.preserve` calls `chmodSync(cwd, st.mode)`, changing the cwd's mode to `d`'s mode instead of GNU's `preserving permissions for ''` error.

Acceptance target when implemented: per-child intent plan (`joinPath(src, child)` → `joinPath(cwd, child)`), per-child `-n` and `-p` semantics, verified under both bare `Shell` and `createProjectTerminalNamespace` (`/home/project` and `/` mounts); flip the five declared `cp -r … ""` rows in `packages/shell/tests/empty-operand-declared.test.ts` and `packages/workbench/src/workers/empty-operand-namespace.test.ts`.

Owner: shell. Trigger: recursive `cp` with an empty destination operand `""`. Compat: ⚠️ `docs/public/compat/shell.md`.

Dedup (2026-12-11): `shell/cp-recursive-dot-source` owns `cp -r src/. dist` (trailing `/.` basename), not empty dest `""` or workbench mount-point copy intents; `shell/cp-mv-diagnostics-name-operand` owns diagnostic wording only; traps: none.
