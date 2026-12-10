---
area: runtime-js
status: draft
title: Hard links (`fs.link`, `fs.linkSync`, `fs.promises.link`) throw NotImplementedError
created: 2026-12-09
why: The VFS has no hard links (ADR-0596 §6); a program that hard-links fails loudly where Node links
sources: [ADR-0596, ADR-0443, docs/public/compat/fs.md, docs/public/compat/isolate-host.md]
code: [packages/runtime-js/src/builtins/loud-members.ts, packages/runtime-js/src/builtins/fs.ts]
---

## Context

`fs.link`/`linkSync`/`promises.link` → `NotImplementedError('fs.link' | 'fs.linkSync', 'the
rifty VFS has no hard links, ADR-0596')` (`loud-members.ts`; compat fs.md, isolate-host.md ❌).
Root (`loud-members.ts` comment): the OPFS index keys a file by its path, so one file under
two names has no store. WASI `path_link` is the same gap (`E_NOSYS`,
`runtime-wasi/vfs-symlinks`) — this item owns the VFS mechanism. Symbolic links are real
(ADR-0596). No consumer observed needing a hard link yet; trigger: the first real program
that calls one.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
