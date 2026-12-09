---
area: vfs
status: draft
title: Per-file OPFS layout keeps modes in memory only and refuses symlinks
created: 2026-12-09
why: SDK `initBackend()` and worker boot without storage use the per-file layout; there a chmod is lost on reload and `symlink` throws, where the replica layout persists both (ADR-0596 §6)
sources: [ADR-0596, docs/public/compat/fs.md]
code: [packages/vfs/src/opfs-sync.ts, packages/vfs/src/opfs-preload.ts, packages/vfs/src/opfs.ts, packages/vfs/src/boot.ts, packages/rifty/src/default-vfs.ts, packages/runtime-js/src/worker-entry.ts]
---

## Context

`boot.ts`: no `storage` → `installOpfsFs(root)` (per-file `files` layout); with `storage` →
replica. Reached by SDK `initBackend()` (`default-vfs.ts`) and `worker-entry.ts` boot without
`startup.storage`. Workbench and playground use the replica (modes and links persisted).

Per-file layout: `chmodSync` sets the index entry only; the index rebuilt on reload
(`opfs-preload.ts` `walkOpfsTree`) gives every file 0o644, every dir 0o755. `symlinkSync` →
`NotImplementedError('opfs.files.symlink')`; async `OpfsVfs.chmod` keeps bits in its own
in-memory table (`opfs.ts`), lost on reload as well. Two tables also split one session: a
`chmodSync` is not in the paired `asyncVfs().stat(...).mode` (0o644), an async `chmod` not in
`statSync`. Fix shape: one table — the paired `OpfsVfs` reads/sets bits through the
`OpfsFsSync` index (`installOpfsFs` builds both); a standalone `OpfsVfs` keeps its own. Compat
fs.md ⚠️. Not built now: manager decision 2026-12-09 "B". Same class (metadata not persisted
by the per-file layout): `vfs/opfs-mtime-atime-cross-reload-persistence`.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
