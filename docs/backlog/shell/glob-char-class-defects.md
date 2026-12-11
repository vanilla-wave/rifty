---
area: shell
status: draft
title: Glob segment matcher (`_glob.ts`) mishandles reversed ranges and POSIX bracket classes
created: 2026-12-11
why: "`matchSegment` compiles `[…]` to a JS RegExp without validating reversed ranges or supporting POSIX character classes, so `[z-a]*` throws an unhandled `SyntaxError` out of `Shell.run` and `[[:alpha:]]*` stays literal"
sources: [docs/public/compat/shell.md, packages/shell/tests/glob-pathname-declared.test.ts]
code: [packages/shell/src/commands/_glob.ts]
---

## Context

Found during PR #772 (`t3/shell-glob-absolute-root`) Round 1 cross-review; pre-existing on `main` (`a1adfb9df`). Refreshed after PR #772 adopted `C.UTF-8` code-point matching (`u` flag + code-point bracket reading in `_glob.ts`) and per-character quote provenance (which fixed `[a\-z]` and non-ASCII `?`/`[…]` matching).

Remaining defects under `LC_ALL=C.UTF-8` (GNU bash 5.2.21 vs rifty `Shell`, `MemoryFsSync`, dir containing `a`, `b`, `-`, `z`):

| Pattern | GNU bash (`LC_ALL=C.UTF-8`) | rifty (`_glob.ts`) |
|---|---|---|
| `[z-a]*` | `[[z-a]*]` (exit 0) | throws `SyntaxError: Invalid regular expression: /^[z-a][^/]*$/u: Range out of order in character class` |
| `[[:alpha:]]*` | `[a] [b] [z]` | `[[[:alpha:]]*]` (literal) |

## Open questions

- Should unsupported POSIX bracket classes (`[[:alpha:]]`, `[=a=]`, `[.ch.]`) be implemented or throw `NotImplementedError`?

Owner: shell (`packages/shell/src/commands/_glob.ts`, also used by `find -name`).
Dedup (2026-12-11): `shell/glob-expansion` (multi-segment, `**`, `{a,b}`); `runtime-js/fs-glob-matchesglob-minimatch` (`node:fs.glob`); `docs/adr/README.md` §Declined concepts / `docs/process/traps.md`: no match.
