---
area: runtime-js
status: draft
title: "`cp` gives an overwritten destination a new identity on every store, as Node's unlink does"
created: 2026-12-01
why: "After `cp` over an existing file `statSync().ino`/`birthtimeMs` stay the old file's, and an fd in another process or worker realm opened before the copy reads and overwrites the new file; Node has a new file and the fd keeps the old one"
sources: [tools/node-parity-runner/cases/fs/cp-replaced-fd-program.ts, docs/adr/vfs/0576-fssync-positional-read-and-write-by-range.md]
code: [packages/runtime-js/src/builtins/fs-cp.ts, packages/runtime-js/src/builtins/fs-fd.ts, packages/vfs/src/fs-sync.ts]
---

## Context

Found 2026-12-01 in the unit «fd writes and cp as Node» (branch `t3/fs-fd-write-cp-as-node`), Node
v24.16.0 on Linux x64, rifty in-process, isolate, Workbench, SDK. Which forms unlink in Node (measured):
every single file copied with `force` (`cpSync`, `promises.cp`), every overwritten file of a
`promises.cp` tree, of a `cpSync` tree with a `filter`. In place: `cpSync` of a directory without a
`filter` (C++ walk), `copyFile*`.

That unit did the loud half in the realm's fd table (`replacingFiles`, `fs-fd.ts`): once the store
is called, the held fds answer `ENOENT` permanently, never the new file (Decisions). Left, pinned beside
Node's line (`cp-replaced-fd-program.ts`, node-file rows on every host; `fs-cp.fault.test.ts`):

| | Node | rifty |
|---|---|---|
| `ino` / `birthtimeMs` of the destination after each unlinking form (`cpIdentity`) | new | same |
| the old fd, same realm, sync and callback forms (`cpReplacedFd`) | the old bytes | `ENOENT` |
| the same bytes copied again over a file an fd reads | `SAME` | `ENOENT` |
| a copy the store refuses or fails (quota, a claim path's `EPERM`, a refused single file, a tree stopped midway, an owner that applied and then failed) | the fd keeps the old bytes (the files not reached: their fds) | every held fd `ENOENT` (main: kept reading the untouched file) |
| an fd whose file was unlinked or renamed away before the copy | the old file | `ENOENT` (also for a `cpSync` tree without a filter, in place for existing files) |
| an install-stamp file the owner's tree copy excludes, held by a guest fd | fd kept (no claims in Node) | `ENOENT` |
| the file renamed back to the path after the copy | the fd is valid again | still `ENOENT`: the mark is permanent |
| a source file that another process creates during the copy | its fd keeps the old file | the fd stays on the path: the new file |
| the old fd, another process (`cpOtherProcess`) or worker realm | the old bytes | the new file |
| a failed copy | has unlinked the destination | leaves the old file |

Kill condition of these pins: fds bound to a file identity, not a path — the open-file handle owned by
`vfs/fs-sync-fd-api-and-fsync-durability` (descriptors surviving unlink and replacement, every
operation). This item is narrower: the `cp` destination's identity (`ino`, `birthtime`) on every store
and the residue above; the cross-realm fd and the identical-bytes `ENOENT` close only with
that owner.

A spiked direction, run green over every store and dropped from that unit (a store-contract change):

- `FsSync.cpSync(src, dst, { recursive, replace })`: `replace` = every overwritten file becomes a new
  one (fresh `ino`, `birthtime`, `atime`; the strictly monotonic `mtime` of ADR-0167 kept). The store
  swaps the identity when it writes: no unlink, so no window where the path is absent, and a copy that
  fails leaves the old file whole (Node has unlinked it already: a declared difference).
- Why in the store: a plain tree is one store call, and a per-file walk from `fs.ts` meets the
  install-stamp claims the owner's `copyPlan` silently excludes (`install-claim-guard.ts`): working
  copies of a tree with `node_modules` would become `EPERM`. A walk also costs 3–4 sync-RPCs a file.
- Where it sat: `MemoryBackend.copyFile/cpRecursive` (memory, isolate), `OpfsFsSync` (a private
  `copyFile`), the `fs.cp` RPC payload and handler, `OwnerVfsAuthority` (the same one mutation per file,
  no removal event), `InstallClaimFs`. Forwarders that pass the options on as they are:
  `LayeredFsSync`, `NoCoiProjectFs`, `ProjectTerminalFsSync`. An implementation that ignores `replace`
  is silently in place: it needs one shared suite.
- The realm's fds could then be marked by a changed `ino`, exact also for a tree stopped midway.
- Fault rows: a tree stopped midway, the owner failing before and after it applied, OPFS write-through
  quota (`persist report`), a claim in the source and in the target.

Open: an fd of another realm stays on the new file unless each fd operation compares the `ino` (a
round trip per call) or rifty gets open-file handles (ADR-0576's limit).

Owner: runtime-js fs + vfs. Compat: `fs.md` «`cp` over an existing file». Dedup (2026-12-01): `cp`,
«inode», «identity» in titles, `code:`, traps, ADR Declined concepts: no item
(`fs-cp-type-mismatch-error-codes` is the error codes).

## Decisions

- 2026-12-05 (manager, review round 1 of PR #520; not the user's words): which fds lose their path is
  derived from the copy, never from file content (a content judgment read a new file through an old fd
  when the source sat inside the destination or a write landed between copy and check). Never the new
  file through an old fd, sync and callback forms, a write racing the copy in the same realm included.
- 2026-12-06 (manager, review round 3 of PR #520; not the user's words; replaces the round-1 entry's
  «a copy that applied nothing marks nothing» and «a failure the store cannot itemize marks the planned
  set»): the question «did the store apply?» is removed, not answered — no host-independent answer
  exists (content in round 1, error type in round 2, error identity in round 3: `ProjectTerminalFsSync`
  rethrows every owner `VfsError` as a new object). A copy refused by rifty or by every store before it writes marks
  nothing (a non-recursive directory, a copy into itself, a file onto itself, `force: false`,
  `errorOnExist`, a filtered-out entry); once the store is called every held fd is marked, whatever the
  outcome. Price, accepted: after a store-refused copy the fd is `ENOENT` where Node reads the old bytes
  and main kept reading the untouched file — loud, rifty's existing answer for an fd whose file Node
  unlinked, and it needs no contract from any store or wrapper. The identical-bytes re-copy is the same
  trade.

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
