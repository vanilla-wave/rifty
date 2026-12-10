---
area: runtime-js
status: draft
title: `path.posix` lacks Node's `_makeLong`, `matchesGlob` and cross-references; `require('path')` is not `path.posix`
created: 2026-09-23
why: Node's `path` is its `posix` object (`require('path') === require('path').posix`, `posix.posix === posix`, `posix.win32 === win32`) with `_makeLong`/`matchesGlob`; rifty's POSIX module is a separate object without them — reads `undefined`, a named import a link-time `SyntaxError`
sources: [docs/backlog/runtime-js/reference/path-posix-win32-builtins-evidence.md, docs/backlog/runtime-js/reference/path-posix-win32-builtins-final-green.json, docs/public/compat/modules.md]
code: [packages/runtime-js/src/builtins/path.ts, packages/runtime-js/src/builtins/index.ts]
---

## Context

REV-12 discovery (`runtime-js/reference/path-posix-win32-builtins-evidence.md`). The win32 half
is done: `path.win32` / `node:path/win32` are Node v24.16.0's own `lib/path.js` win32 object
(`path-node/`, ADR-0574 pipeline; PR esm-tla-cycle-and-exit), `matchesGlob` a named gap
(`NotImplementedError('path.matchesGlob')`). Left: rifty's `path`/`path.posix` (`builtins/path.ts`)
lacks `_makeLong`, `matchesGlob` and the `posix`/`win32` cross-references, and is not the same
object as `require('path')`. Compat ⚠️ `docs/public/compat/modules.md` `node:path/posix`.

## Next

Owner runtime-js; trigger: the first consumer reading one of the members, or a `node:path`
rework. Parity first (`path/posix-subpath-*` print the members). Candidate: take Node's posix
object from the same generated `lib/path.js` (its `cwd` is the process facade `fs` uses) —
probe rifty's own `path.resolve` / `relative` callers (VFS paths) before switching.
