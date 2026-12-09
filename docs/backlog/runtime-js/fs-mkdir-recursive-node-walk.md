---
area: runtime-js
status: draft
title: "`fs.mkdirSync`/`mkdir` with `recursive` return the first directory made and walk the path as Node's `MKDirpSync` does"
created: 2026-12-09
why: Node returns the first created path (packages use it to know what they made); rifty returns `undefined`, and a `..` over a missing name refuses where Node creates
sources: [docs/adr/vfs/0596-symbolic-links-and-permission-bits-in-the-vfs.md]
code: [packages/runtime-js/src/builtins/fs.ts, packages/vfs/src/links.ts]
---

## Context

Found by PR #733 cross-review round 4. Node 24.16.0 (Linux) vs rifty (branch `t3/vfs-modes-links`),
2026-12-09, cwd `/project`, `s/sub` a directory, `deep -> s/sub`:

| call | Node | rifty |
|---|---|---|
| `mkdirSync('deep/../real/in',{recursive:true})` | `'deep/../real'` (creates `s/real/in`) | `undefined` (creates it) |
| `mkdirSync('deep/../r2',{recursive:true})` | `'deep/../r2'` | `undefined` |
| `mkdirSync('lc/../nope/../x',{recursive:true})` (`lc -> a/b/c`) | `'lc/../nope'`; makes `a/b/nope`, `a/b/x` | `ENOENT mkdir` |
| `mkdirSync('a/b/dg/y',{recursive:true})` (`dg -> missing/deeper`, dangling) | `ENOENT mkdir` | ok, creates `a/b/missing/deeper/y` (the link's target) |

Node's `MKDirpSync` (src/node_file.cc) works on the path string: `mkdir`; on `ENOENT` push the
string's `dirname` (cut at the last `/`) and retry; `EEXIST` of a directory passes. So
`nope/..` is made before `..` is taken. Same in `fs.mkdir` and `fs.promises.mkdir`.

Owner: runtime-js. Trigger: a package using the return value (e.g. to clean up what it
made) or mkdir -p through `..` over a missing name. Compat: none yet.

Dedup (2026-12-09): «mkdir», «recursive», «first created» in backlog titles/`code:`, compat fs.md: no item.
