---
area: runtime-js
status: draft
title: rifty's `process.stdin` has no pull surface: `pipe`, `read`, `'readable'`, async iteration throw
created: 2026-12-09
why: `process.stdin.pipe(process.stdout)` — the shape of `cat`-like CLIs and of stdin-to-stream code — throws `NotImplementedError('process.stdin.pipe')` in a rifty child; Node pipes the bytes
sources: [docs/public/compat/process.md]
code: [packages/runtime-js/src/builtins/process-stdin-reader.ts]
---

## Context

Probe 2026-12-09, branch `t3/child-process-commands` over main `6a93cbc97`, Node v24.16.0, parity runner
child-worker mode: parent `spawn(process.execPath, ['echo.js'])` then `child.stdin.end('hello')`, `echo.js` =
`process.stdin.pipe(process.stdout);`.
- Node: `{"code":0,"out":"hello","err":""}`
- rifty: `{"code":1,"out":"","err":"NotImplementedError: Not implemented: process.stdin.pipe"}`

`NodeStdinEmitter` throws for `pipe`, `read`, `on('readable')`, `[Symbol.asyncIterator]`, `setRawMode`
(compat process.md row «Flowing stdin»: loud gaps), on every host (`stream-core-consumer-guard-rows` row C14).
Flowing `on('data')` works. Dedup: `node-stdin-program` (`node -`), `process-stdin-no-input-never-ends`,
`child-stdin-destroy-no-eof` — none covers the pull surface; `stream-core-node-sources` pins «`process.stdin`'s
pull APIs» with no owner, and `epics/node-streams-as-in-node/map.md` §Out of scope names `process.stdin` as a
next-goal candidate — this item is that gap's record.
Owner runtime-js stdin; trigger: a CLI in a user scenario that pipes or iterates stdin.
