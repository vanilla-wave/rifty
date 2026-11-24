---
area: runtime-js
status: draft
title: stream.pipeline (callback form) accepts async generator stages, as Node
created: 2026-11-24
why: rifty's callback `stream.pipeline` throws `argument must be a stream` for an async generator stage where Node pipes through it; the promise form accepts generators
user_story: As a program transforming a stream with `stream.pipeline(src, async function* (s) { … }, dest, cb)`, I want it to run as in Node, but today the call throws before any data
sources: [docs/backlog/distribution/isolate-host-fs-read-stream-needs-web-readablestream.md, docs/public/compat/streams.md]
code: [packages/io/src/streams/pipeline.ts]
---

## Context

External review of PR #437 (2026-11-24), re-run on the isolate guest @ 59349db9e vs Node
v24.16.0 (`/tmp` scratch probe), source independent of fs:

```
stream.pipeline(stream.Readable.from(['ab']), async function* (src) { for await (const c of src) yield c; },
  fs.createWriteStream('p.txt'), (e) => console.log('cb', e ? e.message : 'ok', fs.readFileSync('p.txt', 'utf8')))
node:  cb ok "ab"
rifty: throws pipeline: argument must be a stream (index 1 received a non-stream value)
```

`packages/io/src/streams/pipeline.ts:55` refuses any non-stream stage; `stream/promises`
`pipeline` with a generator stage runs. Loud (a synchronous throw), undeclared: compat
streams.md `pipeline` row names only the callback arguments
(`runtime-js/stream-pipeline-finished-callback-args`).

Dedup: grep `pipeline`/`generator` over `docs/backlog`, `docs/process/traps.md`, ADR §Declined —
`stream-pipeline-finished-callback-args` (callback arguments), no match.

Owner: runtime-js (streams, `@riftydev/io`). Trigger: a package using the callback `pipeline`
with a generator stage.
