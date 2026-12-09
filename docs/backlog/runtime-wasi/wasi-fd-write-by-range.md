---
area: runtime-wasi
status: draft
title: WASI fd writes copy the whole file per call and keep a per-fd image
created: 2026-12-09
why: `fd_write` rewrites the whole file through `writeFileSync` per iov, `fd_pwrite` and `fd_filestat_set_size` per call, from a per-fd image of the file, so a write loop is quadratic and an fd whose image went stale overwrites bytes another writer put there
sources: [docs/adr/vfs/0576-fssync-positional-read-and-write-by-range.md]
code: [packages/runtime-wasi/src/syscalls/fd.ts]
---

## Context

Found while delivering unit 4c (`runtime-js/fs-fd-write-by-range`, ADR-0576 correction 2026-12-09), read in
code, not run (`packages/runtime-wasi/src/syscalls/`):

- `fd_write` (`fd.ts`, loop over iovs): grows `fdEntry.data` to the exact new size (copying it) and calls
  `syncMirror().writeFileSync(path, next)` per iov; `fd_pwrite` writes once per call, after its loop;
  `fd_filestat_set_size` writes the whole file. An OPFS store copies once more per `writeFileSync`.
- The image: `path_open` loads `mirror.readFileBytesSync(path)` once (`path.ts`), the store's own array on
  Memory and OPFS; nothing reloads it. Two fds opened with no write between share that array, and a write
  that does not grow the file writes into it in place — before `writeFileSync` runs, so also into the store's
  live cache. Once one fd grows the file (a new array) or another writer (node:fs, another fd) replaces it,
  the other fd's image is stale: its next write puts the old bytes back. Its reads are stale too.
- Today's image is also what keeps an fd reading its file after an unlink (a later write recreates the path);
  that fork is `runtime-js/fs-fd-keeps-the-opened-file` and the inode-bound fd question of
  `vfs/fs-sync-fd-api-and-fsync-durability`.

## Question

Should WASI fds stop keeping a per-fd image of their file, and what then answers an fd whose file was unlinked
(the fork above)? Evidence first: a RED with two fds interleaved on one file, and a wasm guest's write loop
byte count at the `FsSync` seam.
