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

That unit did the loud half in the realm's fd table: the fds on an overwritten file answer `ENOENT`
(`replacingFiles`, `fs-fd.ts`), never the new file. Left, pinned beside Node's line:

| | Node | rifty |
|---|---|---|
| `ino` of the destination after each unlinking form (`cpIdentity`) | new | same |
| its `birthtimeMs` | new | same |
| the old fd, same realm (`cpReplacedFd`) | the old bytes | `ENOENT` (open-file handles: ADR-0576) |
| the old fd, another process (`cpOtherProcess`) or worker realm | the old bytes | the new file |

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
- The realm's fds could then be marked by a changed `ino` instead of by content.
- Fault rows: a tree stopped midway, the owner failing before and after it applied, OPFS write-through
  quota (`persist report`), a claim in the source and in the target.

Open: an fd of another realm stays on the new file unless each fd operation compares the `ino` (a
round trip per call) or rifty gets open-file handles (ADR-0576's limit).

Owner: runtime-js fs + vfs. Compat: `fs.md` «`cp` over an existing file». Dedup (2026-12-01): `cp`,
«inode», «identity» in titles, `code:`, traps, ADR Declined concepts: no item
(`fs-cp-type-mismatch-error-codes` is the error codes).

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
