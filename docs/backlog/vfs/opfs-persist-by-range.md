---
area: vfs
status: draft
title: OPFS persists a range write as the whole file
created: 2026-12-09
why: After unit 4c an fd write costs its bytes over RPC and in Memory, but an OPFS store still copies the whole file — per op in the `files` layout (content cache and write-through), per commit in `replica`
sources: [docs/adr/vfs/0576-fssync-positional-read-and-write-by-range.md]
code: [packages/vfs/src/opfs-sync.ts]
---

## Context

Found while delivering unit 4c (`runtime-js/fs-fd-write-by-range`, branch `t3/fs-fd-filehandle`), recorded in
the ADR-0576 correction 2026-12-09. `OpfsFsSync.writeFileRangeSync` (`opfs-sync.ts`):

- `files` layout (`boot.ts` without storage options): the bytes handed to the write-through task are never
  written in place, so each call copies the whole file into a new buffer (`roomOf` is kept for `replica` only),
  then `stampContent` → `enqueueWriteThrough(path, wholeFile)` — one whole-file `surface.writeFile` per call,
  not merged per path by the scheduler: O(file) twice per write;
- `replica` layout (`boot.ts` with storage options; Workbench `workbench-owner-storage.ts`): the cache grows in
  place; `persistReplicaBatch` → `replicaImage` copies each touched file whole once per commit; writes issued
  while a commit is in flight share the next one; a compaction commit writes a base image of every indexed
  file. A write loop costs O(file × commits) plus compactions.

Not measured on a browser yet. Format fact for `replica`: its records are whole images (`ReplicaImage`,
digest over the record), so a range record is a codec change.

## Question

Should each layout persist a range write as its range, and by what carrier (open: no spike yet; the current
`files` surface writes through `createWritable`, and a sync access handle exists only in dedicated workers)?
With it: crash/reload consistency rows, and whether the commit cost matters next to the publication cost
(`perf/workbench-guest-write-cost-grows-with-project`).
