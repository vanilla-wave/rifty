---
area: runtime-js
status: draft
title: An empty fs path ('' or a zero-length Buffer/Uint8Array) opens the cwd where Node gives ENOENT
created: 2026-11-29
why: "`fs.openSync('')` returns an fd of the cwd (a directory) where Node v24.16.0 throws `ENOENT: no such file or directory, open ''`; `fs.createReadStream(new Uint8Array(0))` opens instead of erroring"
sources: [tests/integration/node-streams-differential/programs/p5-process-members.cjs, tests/integration/node-streams-differential.test.ts]
code: [packages/runtime-js/src/builtins/fs-path.ts, packages/runtime-js/src/builtins/fs.ts]
---

## Context

Stream core 8a differential (PR #471 review round 4, 2026-11-29, branch merged with main
`cd1bda7bc`, Node v24.16.0, in-process column): `fs.openSync('')`, `fs.openSync(new Uint8Array(0))`,
`fs.openSync(Buffer.alloc(0))` return an fd whose `fstatSync(fd).isDirectory()` is `true`, and
`fs.open('', cb)` calls back without an error; live Node and Node's core on Node's bindings give
`ENOENT` for each. Through Node's stream core: row `fs.createReadStream(empty Uint8Array path)` of
`p5-process-members.cjs` — Node `'error'` `ENOENT: … open ''`, rifty `'open'` (pinned to this item).
Read, not probed per call: `builtins/fs-path.ts` `pathToString` passes `''` and a zero-length view
through, `resolvePath` joins the cwd with `''`, which is the cwd; `fs.ts` `openSync` → `openPreflight`
resolves through it and has no empty-path check. Other fs entry points with an empty path and the other hosts: not measured.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
