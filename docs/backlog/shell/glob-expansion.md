---
area: shell
status: draft
title: Shell multi-segment glob (`a/*/b`), globstar (`**`), and brace expansion (`{a,b}`)
created: 2026-06-08
why: "single-segment globs (`*`, `?`, `[abc]`, absolute root `/*`, trailing-slash directory-only `*/`, per-character quote/escape provenance) are implemented in `packages/shell/src/glob-expand.ts` and `packages/shell/src/tokenize.ts` (ADR-0091), but multi-segment globs, `**`, and `{a,b}` still pass through literally"
sources: [docs/public/compat/shell.md, packages/shell/tests/glob.test.ts, packages/shell/tests/glob-pathname-declared.test.ts]
code: [packages/shell/src/glob-expand.ts, packages/shell/src/commands/_glob.ts]
---
## Context
Refreshed 2026-12-11 after `glob-absolute-root` and per-character quote provenance landed (single-segment pathname expansion — including root-anchored `/*`, `/?`, `/[a-z]*`, `$UNSET/*`, `//*`, `/./*`, `/../*`, trailing-slash directory-only `*/`, `/*/` following symlinks to directories, and per-character quoting/escaping across `'…'`, `"…"`, `\`, `~`, `$VAR` — lives in `packages/shell/src/glob-expand.ts`, `packages/shell/src/commands/_glob.ts`, and `packages/shell/src/tokenize.ts`, verified against GNU bash 5.2 / coreutils 9.4 in `packages/shell/tests/glob-pathname-declared.test.ts`).

Remaining gaps:
- Multi-segment globbing (unquoted metacharacters in a non-final path segment, e.g. `*/*`, `/*/*`, `/t/*/*`, `*/g`, `src/*/index.ts`) — currently passed through literally without half-expanding.
- Globstar `**` and brace expansion `{a,b}` (documented deferrals in `docs/public/compat/shell.md`).
- Bracket-expression / non-ASCII byte-matching defects (`[z-a]`, `[[:alpha:]]`, `?` byte widths) — owned by `docs/backlog/shell/glob-char-class-and-byte-matching.md`.
- Redirect target globs (`> /t/f*o`, `> /t/f*`, `< /t/f*`) — owned by `docs/backlog/shell/redirect-target-glob-and-quote-handling.md`.
