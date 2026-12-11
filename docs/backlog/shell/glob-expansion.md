---
area: shell
status: draft
title: Shell multi-segment glob (`a/*/b`), globstar (`**`), and brace expansion (`{a,b}`)
created: 2026-06-08
why: "single-segment globs (`*`, `?`, `[abc]`) are implemented in `shell.ts` (`expandGlob`, ADR-0091), but multi-segment globs, `**`, and `{a,b}` still pass through literally"
sources: [docs/public/compat/shell.md, packages/shell/tests/glob.test.ts]
code: [packages/shell/src/shell.ts, packages/shell/src/commands/_glob.ts]
---
## Context
Refreshed 2026-12-11 (previously stale: claimed no glob expansion existed). Single-segment pathname expansion (`*`, `?`, `[…]`) is implemented in `packages/shell/src/shell.ts` (`expandGlob`, `glob.test.ts`). Remaining gaps:
- Multi-segment globbing (metacharacters in a non-final path segment, e.g. `src/*/index.ts`)
- Globstar `**` and brace expansion `{a,b}` (documented deferrals in `docs/public/compat/shell.md`)
- Absolute single-segment globs (`/*`, `$UNSET/*`) expanding from cwd instead of `/` — owned separately by `docs/backlog/shell/glob-absolute-root.md`.
- Escaped glob characters (`\*`) — owned by `docs/backlog/shell/escaped-glob-quoting.md`.
- Redirect target globs — owned by `docs/backlog/shell/redirect-target-glob-and-quote-handling.md`.
