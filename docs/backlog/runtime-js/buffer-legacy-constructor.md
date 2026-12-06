---
area: runtime-js
status: draft
title: "`new Buffer('x')` is an empty buffer and `Buffer('x')` throws, so archiver's `append('text')` writes a zero-length entry silently"
created: 2026-12-01
why: a library that still builds buffers the old way loses its bytes with no error; archiver-utils 2.1.0 does (`exceljs`'s streaming writer gives it every XML part as a string)
sources: [PR-516]
code: [packages/io/src/buffer.ts]
---

## Context

PR #516, outside review round 1 (not that PR's: main and its head are alike). Node v24.16.0 against rifty, 2026-12-01, linux-x64:

| expression | Node | rifty (`require('buffer').Buffer`) |
|---|---|---|
| `new Buffer('x')` | `x` | 0 bytes |
| `new Buffer('6162', 'hex')` | `ab` | 6162 zero bytes |
| `new Buffer('ab', 'latin1')` | `ab` | 0 bytes |
| `new Buffer('5')` | `5` | 5 zero bytes |
| `new Buffer([97, 98])` | `ab` | `ab` |
| `Buffer('x')` | `x` | throws `Class constructor BufferImplementation cannot be invoked without 'new'` |

Hosts: the isolate guest (main's build and PR #516's) and in-process (`runInRifty`): run. SDK and Workbench: not run; the
same class (`packages/io/src/buffer.ts`, a subclass of `Uint8Array` with no constructor of its own, so a string is a length).
Node also warns `DEP0005` outside `node_modules`: not compared.

Reach, isolate, main and head alike: `archiver` 5.3.2 (`store: true`) `append('hello-archiver', { name: 'a.txt' })` gives a 108-byte zip
without the text, exit 0. The cause by reading: `archiver-utils` 2.1.0 `index.js:87`, `return new Buffer(source)`. `exceljs` 4.4.0's
`WorkbookWriter` passes archiver its parts as strings (`lib/stream/xlsx/workbook-writer.js`: styles, theme, rels, content types, app,
core, shared strings, workbook). Not run: that writer end to end; its default deflate meets the zlib ceiling (loud), so only a stored
zip would get there. The library tests read and write through `JSZip` (`Buffer.from`) and do not reach it: their
`WorkbookWriter` rows stop at the zlib ceiling. `unzipper` 0.10.14 and `fstream` 1.0.12 hold the call too: reach not checked.

2026-12-06, the isolate guest has `node:zlib` (ADR-0573 unit 3): `exceljs`'s `WorkbookWriter` now runs end to end there and
writes an xlsx whose nine string parts are empty (the node:zlib goal carrier's step 1, exit 0; its deflated sheet is Node's bytes).
Pinned: `packages/isolate-host/tests/zlib-scenario.test.ts` step 1.

Dedup 2026-12-01: no item on the legacy constructor (titles, `code:`, ADR-0030, `buffer-alloc-events-once-arg-errors`,
`buffer-pending-statics`, traps); no declined concept.

## Challenge

challenge: 2026-12-01 — not run (factual capture; no direction adopted)
