---
area: runtime-js
status: draft
title: A file descriptor keeps the file it opened after an unlink, a rename or a replacement, on every host
created: 2026-12-01
why: rifty's descriptor record is a path, so after unlink or rename-away a read, write or fstat by descriptor is ENOENT, and after a rename-over or unlink-and-recreate it silently reads and overwrites the other file (a named gap in the isolate guest), where Node's descriptor is the opened file
user_story: As a program that unlinks its temp file once opened, or whose file is replaced by an atomic rename while a stream reads it, I want the descriptor to stay on the file it opened, but today rifty errors or works on the other file
sources: [docs/adr/vfs/0576-fssync-positional-read-and-write-by-range.md, docs/backlog/runtime-js/fs-streams-node-source-isolate.md, docs/backlog/epics/node-streams-as-in-node/map.md]
code: [packages/runtime-js/src/builtins/fs.ts, packages/isolate-guest/src/guest/open-file.ts, packages/isolate-host/tests/fixtures/fs-streams/open-file.cjs, packages/vfs/src/memory-backend.ts]
---

## Context

Absorbs `fs-read-stream-reads-snapshot-not-open-file` (it lives on the parked branch `t3/isolate-fs-read-stream`, PR #437): its live
append, rewrite and truncate rows are Node's in the isolate since unit 9-i (streams read by descriptor); its unlink and rename rows are here.

`fdTable` holds a path (`fs.ts` `openSync`), every call by descriptor goes to `syncMirror()` by it; `FsSync` has no open-file handle.
ADR-0576 §Consequences declares it: «Unlink, rename-away or rename-over while open stays ⚠️ … the next read is `ENOENT` or sees
the new file».

Program `open-file.cjs`, 16 changes and none × 16 moments (both streams open and mid-way, twelve calls by descriptor, sync and callback),
plus `cp` over the file in 3 forms, Node v24.16.0 vs the isolate guest, 2026-12-06:

| the path after the change | Node | rifty |
|---|---|---|
| the same file (append, truncate, rewrite, `copyFile` over, a write by another descriptor, `utimes`, renamed away and back) | the file's new bytes | = |
| no file (`unlink`, rename away, `rm` or rename of the directory) | reads on; writes land in the moved or unlinked file | `ENOENT` |
| another file (recreated, renamed over, the directory recreated, a directory) | the opened file; the other untouched | isolate guest, since unit 9-i: `ENOENT` from then on (the descriptor has lost its file, as after a `cp` over it, PR #520); other hosts: the other file is read and overwritten, silently |

The isolate's check is the store's `ino` at open against the path's `ino` at each call (`open-file.ts`, put by the guest's build into
`fs.ts`'s `openSync` and `fs-fd.ts`'s `onFdFile`, the one point PR #520's mark of a `cp` passes too). It makes the loss loud, it does not
close it; about +0.6 µs a sync call by descriptor.

Other hosts' streams: today's hand-written classes keep their own image (no descriptor), so the silent rows there are the calls by
descriptor alone until 9r/9w.

Fork: a handle in `FsSync` (memory: the node; OPFS, the RPC relays and the owner: a handle id and its lifetime) or an inode-keyed store. Every
implementation decides (ADR-0576's rule); fault rows for a handle whose owner dies.

Owner: runtime-js with vfs. Trigger: a program that meets either row (temp file unlinked once opened, atomic replace of a file being
streamed), or 9r/9w, which give these rows to the browser hosts' streams.
