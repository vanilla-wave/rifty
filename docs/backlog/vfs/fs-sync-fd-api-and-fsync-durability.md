---
area: vfs
status: draft
title: Lower-layer FsSync fd API (inode-bound fds)
created: 2026-06-12
why: runtime-local node:fs fds and WASI positional fd syscalls resolve through paths; true inode-like open-unlink/rename semantics need a lower VFS fd design and ADR (fsync durability delivered 2026-12-09, ADR-0576 correction)
user_story: As a dev keeping an `openSync` fd valid across `unlinkSync`/`renameSync`, I want Node-like inode-bound fds, but today fds resolve by path
sources: [docs/research/open-webcontainers-alternative-2026-06.md, ADR-0072, ADR-0090]
code: [packages/vfs/src/fs-sync.ts, packages/vfs/src/sync-mirror.ts, packages/vfs/src/opfs-sync.ts]
---

## Context

The runtime slice implements practical fd coverage at the runtime layer:
`node:fs` has a path-backed fd table, and WASI now implements `fd_pread`,
`fd_pwrite`, and `fd_filestat_set_size` over its existing fd table. That closes
the high-frequency build-tool surface without adding public lower-layer API.

What remains is lower-layer fidelity, not immediate consumer adoption: Node keeps open file
descriptors bound to file objects across unlink/rename, while the runtime-local
table resolves through paths. (Durability: `FsSync.syncFile`, below.)

## Options or Next

- Design a public `FsSync` fd primitive set only with a dedicated ADR. This is a
  cross-package lower-layer contract, like ADR-0090's copy/cp/rename precedent.
- Decide whether fd handles are inode-like handles, path-backed handles, or
  backend-specific capabilities with documented limitations.
- 2026-12-09: `fsync` delivered (`FsSync.syncFile`, ADR-0576 correction 2026-12-09): memory success,
  OPFS waits for its drain (`EIO` on a failed persist), `fsyncSync` in OPFS's own realm a named refusal.
  What stays here: inode-bound fds (also `runtime-js/fs-fd-keeps-the-opened-file`).

## Reversibility

IRREVERSIBLE if it changes `FsSync`: public cross-package API. Keep parked until
a real package or conformance gap proves path-backed runtime fds are insufficient.
