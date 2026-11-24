---
area: runtime-js
status: draft
title: An fs read stream with utf16le encoding keeps a surrogate pair across chunks, as Node
created: 2026-11-24
why: rifty's read-stream decoder carries only an odd byte to the next chunk, so a UTF-16 surrogate pair split at a chunk boundary is emitted as two lone surrogates (written out as U+FFFD) where Node's StringDecoder joins it
user_story: As a program streaming a UTF-16LE file with `encoding: 'utf16le'` into another file, I want the characters outside the BMP intact, but today a pair split by `highWaterMark` turns into `��`
sources: [docs/backlog/distribution/isolate-host-fs-read-stream-needs-web-readablestream.md, docs/backlog/runtime-js/readable-set-encoding-string-decoder-residue.md, docs/public/compat/fs.md]
code: [packages/runtime-js/src/builtins/fs-streams.ts]
---

## Context

External review of PR #437 (2026-11-24), re-run on the isolate guest @ 59349db9e vs Node
v24.16.0 (`/tmp` scratch probe); every rifty host, the code is shared:

```
fs.writeFileSync('u16.txt', Buffer.from('A😀B', 'utf16le'));
fs.createReadStream('u16.txt', { encoding: 'utf16le', highWaterMark: 2 })  // 'data' chunks
node:  ["A","😀","B"]
rifty: ["A","\ud83d","\ude00","B"]
the same chunks written to a write stream, read back as utf8:
node:  "A😀B"      rifty: "A��B"  (exit 0)
```

`ChunkDecoder` (`fs-streams.ts:191`) handles utf16le with `unit = 2`: it carries an odd trailing
byte, not a high surrogate at the end of a decoded chunk. Node routes `encoding` through
`StringDecoder`, which holds the high surrogate for the next chunk. Silent: no error.

Dedup: grep `utf16le`/`surrogate` over `docs/backlog`, `docs/process/traps.md`, ADR §Declined —
`runtime-js/readable-set-encoding-string-decoder-residue` (the same class in `@riftydev/io`'s
`Readable#setEncoding`, `packages/io/src/streams/readable.ts`; a different decoder), no match for
fs streams.

Owner: runtime-js (fs streams). Trigger: a UTF-16 file read by stream with `encoding`, or the
fs streams becoming `stream.Readable` (Node's decoder comes with it).
