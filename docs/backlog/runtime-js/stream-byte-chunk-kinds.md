---
area: runtime-js
status: draft
title: Stream byte chunk kinds and invalid-value rejection
created: 2026-07-12
epic: node-streams-as-in-node
why: core admission now pins string Buffer and plain Uint8Array, but other views and invalid values still diverge
user_story: As a Node stream producer, I want every byte chunk kind accepted or rejected exactly like Node without silent object delivery.
blocked_by: []
sources: [docs/adr/runtime-js/0237-readable-owns-read-hook-dispatch-and-demand-latch.md, docs/public/compat/streams.md]
code: [packages/io/src/streams/readable.ts, packages/io/src/streams/writable.ts]
---

## Context

The covered admission boundary preserves Buffer identity and wraps plain
Uint8Array views. Byte-mode object/number values are still accepted instead of
throwing, while DataView and other TypedArrays do not yet follow Node's Buffer
conversion. The same classification must not drift across stream surfaces.

Ordering constraint (PR #433 review, 2026-11-24): rejecting a byte-mode array breaks exceljs
`csv.writeBuffer` and parity row `stream/stream-hook-transform` "fast-csv shape" until
`writableObjectMode` is honoured (`runtime-js/duplex-writable-surface-gaps`): fast-csv writes row
arrays into a Transform that sets only that option.

## Acceptance

- One byte-chunk classifier covers Readable and Writable cores.
- Buffer, every supported ArrayBufferView, strings, and invalid primitive/object
  values match Node type, identity/backing, encoding, error, and HWM behavior.
- Duplex, Transform, and fromWeb siblings inherit the core result.

## Parity cases

1. Buffer, Uint8Array offset view, DataView, and non-Uint8 TypedArrays.
2. Object, number, bigint, symbol, function, null/undefined per operation.
3. Readable/Duplex/fromWeb and Writable/Duplex/Transform/fromWeb sibling matrix.

## Out of scope

- Covered string/Buffer/plain-Uint8Array admission from ADR-0237.
- Readable demand/refill and Writable dispatch timing.

## Decisions

Refinement must pin Node's copy-versus-shared-backing behavior for each view.

Isolate, unit 8c-i (2026-12-01): this repro equals live Node (`isolate-host/tests/stream-core.test.ts`, row of this
name in `fixtures/stream-core/absorbed-drafts.cjs`). The other hosts: 8c-b.
2026-12-09 (PR #736 review r2, in-process parity runner = `io/src/streams/readable.ts`, Node v24.16.0): string
chunks ignore the `push` encoding argument and the `defaultEncoding` option (always utf8) — wrong bytes:
`push('ff00', 'hex')` → Node `ff 00`, rifty `66 66 30 30`; `{ defaultEncoding: 'base64' }` + `push('AAEC')` →
Node `00 01 02`, rifty `41 41 45 43`. Node (`readableAddChunkPushByteMode`): `encoding ||= defaultEncoding`;
a string whose encoding `!==` `state.encoding` (raw `options.encoding`, or `setEncoding`'s normalized one) is
`Buffer.from(chunk, encoding)` — a pool slice when small — else kept as a string.
