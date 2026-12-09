---
area: runtime-wasi
status: draft
title: WASI `path_link` (hard links) returns E_NOSYS
created: 2026-06-08
why: The VFS has no hard links (ADR-0596 §6); a WASI guest calling `path_link` gets `E_NOSYS`
user_story: As a dev running a compiled binary that hard-links a file via `path_link`, I want the link made, but today it returns `E_NOSYS`
sources: [docs/public/compat/wasi.md, ADR-0596]
code: [packages/runtime-wasi/src/syscalls/path.ts]
---

## Context

`path_link` → `E_NOSYS` (`path.ts`; compat wasi.md ❌). Symbolic links landed with ADR-0596
(2026-12-09): `path_symlink`, `path_readlink`, `lookupflags` `SYMLINK_FOLLOW`, filetype 7 —
`path.ts`, `path-resolve.ts`, tests `path-links.test.ts`. Slug kept for referrers. Mechanism
(no hard-link store) is owned by `runtime-js/fs-hard-links`; this item is the WASI surface.

## Challenge

challenge: 2026-12-09 — finding capture narrowed to `path_link`; no premise critic (README §Challenge)
