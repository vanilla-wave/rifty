---
area: shell
status: draft
title: Glob segment matcher (`_glob.ts`) mishandles reversed ranges, escaped hyphens, POSIX classes, and non-ASCII widths
created: 2026-12-11
why: "`matchSegment` compiles `[…]` and `?` to a UTF-16 JS RegExp without `u` or byte semantics, so `[z-a]*` throws an unhandled `SyntaxError` out of `Shell.run`, `[a\\-z]` expands as a range, `[[:alpha:]]*` stays literal, and `?`/`[…]` match UTF-16 code units rather than `LC_ALL=C` bytes"
sources: [docs/public/compat/shell.md, packages/shell/tests/glob-pathname-declared.test.ts]
code: [packages/shell/src/commands/_glob.ts]
---

## Context

Found during PR #772 (`t3/shell-glob-absolute-root`) Round 1 cross-review; pre-existing on `main` (`a1adfb9df`).

Live probe against GNU bash 5.2.21 (`LC_ALL=C`) vs rifty `Shell` (`MemoryFsSync`, dir containing `a`, `b`, `-`, `z`, `é` [2B], `ｱ` [3B, U+FF71], `😀` [4B, U+1F600]):

| Pattern | GNU bash (`LC_ALL=C`) | rifty (`_glob.ts`) |
|---|---|---|
| `[z-a]*` | `[[z-a]*]` (exit 0) | throws `SyntaxError: Invalid regular expression: /^[z-a][^/]*$/: Range out of order in character class` |
| `[a\-z]` | `[-] [a] [z]` | `[a] [b] [z]` (backslash dropped before `_glob.ts` and `-` compiled as range) |
| `[[:alpha:]]*` | `[a] [b] [z]` | `[[[:alpha:]]*]` (literal) |
| `?` | `[-] [a] [b] [z]` | `[-] [a] [b] [z] [é] [ｱ]` (UTF-16 unit match) |
| `??` | `[é]` | `[😀]` (surrogate pair = 2 UTF-16 units) |
| `???` | `[ｱ]` | `[???]` |
| `????` | `[😀]` | `[????]` |
| `[é]` | `[[é]]` | `[é]` |
| `[!é]` | `[-] [a] [b] [z]` | `[-] [a] [b] [z] [ｱ]` |

## Open questions

- Locale/width policy for `?` and `[…]`: should `_glob.ts` match `LC_ALL=C` UTF-8 bytes or UTF-8 Unicode scalar values (note `glob-expand.ts` sorts matches by `LC_ALL=C` UTF-8 bytes)?
- Should unsupported POSIX bracket classes (`[[:alpha:]]`, `[=a=]`, `[.ch.]`) be implemented or throw `NotImplementedError`?

Owner: shell (`packages/shell/src/commands/_glob.ts`, also used by `find -name`).
Dedup (2026-12-11): `shell/glob-expansion` (multi-segment, `**`, `{a,b}`); `shell/escaped-glob-quoting` (tokenize quote/escape provenance); `runtime-js/fs-glob-matchesglob-minimatch` (`node:fs.glob`); `docs/adr/README.md` §Declined concepts / `docs/process/traps.md`: no match.
