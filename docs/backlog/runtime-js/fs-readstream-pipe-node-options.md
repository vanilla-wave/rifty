---
area: runtime-js
status: draft
title: fs `ReadStream.pipe` follows `Readable.pipe` (options, process-stdio end exemption, unpipe)
created: 2026-09-23
epic: node-streams-as-in-node
why: fs ReadStream owns a separate `pipe` that always calls `dest.end()` and ignores options, so `fs.createReadStream(f).pipe(process.stdout)` throws `TypeError: dest.end is not a function` and `{end: false}` still ends the destination
sources: [docs/backlog/runtime-js/reference/readable-pipe-never-ends-process-stdio-evidence.md, docs/backlog/runtime-js/reference/readable-pipe-never-ends-process-stdio-final-green.json, docs/public/compat/fs.md]
code: [packages/runtime-js/src/builtins/fs-streams.ts, packages/io/src/streams/readable.ts]
---

## Context

REV-12 discovery (Final+GREEN concern, Scope) of
`runtime-js/reference/readable-pipe-never-ends-process-stdio-evidence.md`; pre-existing, not on
vitest's path. `fs-streams.ts:503` `pipe(dest)`: `data` → `dest.write`,
`end` → `dest.end()` unconditionally, no options, no unpipe/cleanup, no
backpressure. rifty: `fs.createReadStream('f.txt').pipe(process.stdout)` →
`TypeError: dest.end is not a function`. Node: fs ReadStream inherits
`Readable.prototype.pipe` (`pipeOpts.end !== false`, process stdio exempt,
unpipe at source end). `pipeline(fs.createReadStream(f), dst)` gets a second
chunkless `dst.end()` (no-op today, evidence §IMPLEMENT). Compat: `fs.md`
`createReadStream` row ⚠️ links here (source
`tools/compat-matrix-generator/fs-matrix.js`).

## Next

Owner runtime-js; trigger: a claimed program piping an fs ReadStream into
process stdio or with `{end: false}`. Parity first: `fs.createReadStream(f)`
piped to `process.stdout`, to a Writable with `{end: false}`, and listener
deltas after end, vs the `stream/pipe-*` cases.

2026-11-17: same root also leaves `setEncoding` absent — `runtime-js/fs-readstream-set-encoding`.

Isolate, unit 9-i (2026-12-01): this repro equals live Node (`isolate-host/tests/fs-streams.test.ts`, rows of this name in
`fixtures/fs-streams/drafts.cjs`). The other hosts: 9r, 9w.
