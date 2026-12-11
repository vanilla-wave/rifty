---
area: shell
status: draft
title: Shell multi-segment glob (`a/*/b`), globstar (`**`), and brace expansion (`{a,b}`)
created: 2026-06-08
why: "single-segment globs (`*`, `?`, `[abc]`, absolute root `/*`, trailing-slash directory-only `*/`) are implemented in `packages/shell/src/glob-expand.ts` (ADR-0091), but multi-segment globs, `**`, and `{a,b}` still pass through literally"
sources: [docs/public/compat/shell.md, packages/shell/tests/glob.test.ts, packages/shell/tests/glob-pathname-declared.test.ts]
code: [packages/shell/src/glob-expand.ts, packages/shell/src/commands/_glob.ts]
---
## Context
Refreshed 2026-12-11 after `glob-absolute-root` landed (single-segment pathname expansion — including root-anchored `/*`, `/?`, `/[a-z]*`, `$UNSET/*`, `//*`, `/./*`, `/../*` and trailing-slash directory-only `*/`, `/*/` following symlinks to directories — lives in `packages/shell/src/glob-expand.ts`, verified against GNU bash 5.2 / coreutils 9.4 in `packages/shell/tests/glob-pathname-declared.test.ts`).

Remaining gaps:
- Multi-segment globbing (metacharacters in a non-final path segment, e.g. `*/*`, `/*/*`, `/t/*/*`, `*/g`, `src/*/index.ts`, including a directory literally named `*` where `*/*` passes through literally and keeps what bash removes) — currently passed through literally without half-expanding.
- Globstar `**` and brace expansion `{a,b}` (documented deferrals in `docs/public/compat/shell.md`).
- Escaped glob characters (`\*`) and partial-word quoting (`"$UNSET"/*`, `"/t/"*`, `'/'*`, `f"o"*` under ADR-0091's whole-word `Token.quoted`) — owned by `docs/backlog/shell/escaped-glob-quoting.md`.
- Redirect target globs (`> /t/f*o`, `> /t/f*`, `< /t/f*`) — owned by `docs/backlog/shell/redirect-target-glob-and-quote-handling.md`.
