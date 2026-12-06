---
area: runtime-js
status: draft
title: Duplex lacks Writable's cork/uncork/setDefaultEncoding and the per-side objectMode options
created: 2026-11-24
epic: node-streams-as-in-node
why: A Node Duplex/Transform inherits every Writable method and takes `readableObjectMode`/`writableObjectMode`; rifty's Duplex has no `cork`/`uncork`/`setDefaultEncoding`/`writableCorked` (TypeError) and ignores the per-side objectMode options (HWM and mode wrong, silently).
sources: ["PR #433 (stream hook dispatch)", docs/public/compat/streams.md]
code: [packages/io/src/streams/duplex.ts, packages/io/src/streams/callable-constructor.ts]
---

## Context

Found by PR #433 (stream hook dispatch) while proving Duplex `_writev`.
Repro 2026-11-24, same program in Node v24.16.0 and the rifty parity runner at `c957fbe43`:

```js
const d = new Duplex({ read() {}, write(c, e, cb) { cb(); } });
['cork', 'uncork', 'setDefaultEncoding'].map((k) => typeof d[k]); d.writableCorked;
const t = new Transform({ writableObjectMode: true, transform(c, e, cb) { cb(null, String(c)); } });
[t.writableObjectMode, t.writableHighWaterMark];
new PassThrough({ readableObjectMode: true }).readableObjectMode;
```

| | Node | rifty |
|---|---|---|
| Duplex `cork`/`uncork`/`setDefaultEncoding` | function ×3, `writableCorked` 0 | undefined ×3, `writableCorked` undefined |
| Transform `writableObjectMode: true` | `writableObjectMode` true, `writableHighWaterMark` 16 | false, 65536 |
| PassThrough `readableObjectMode: true` | true | false |

`d.cork()` throws `TypeError: d.cork is not a function`.

Coupling: fast-csv's `CsvFormatterStream` (exceljs `csv.writeBuffer`) writes row arrays into a
Transform built with `writableObjectMode`; it works today only because the ignored option meets
the byte-mode Writable admitting an array (`runtime-js/stream-byte-chunk-kinds`). Fix this
option before, or with, that admission check — else CSV write and parity row
`stream/stream-hook-transform` "fast-csv shape" break (review of PR #433, 2026-11-24). `writableNeedDrain` is
`runtime-js/writable-sync-dispatch-state`.

Owner: runtime-js (`@riftydev/io` Duplex). Trigger: a package corking a Duplex/socket-like stream, or
one relying on per-side objectMode. Compat streams.md ⚠️ row.

## Challenge

challenge: 2026-11-24 — none (factual capture, measured vs live Node)

Isolate, unit 8c-i (2026-12-01): this repro equals live Node (`isolate-host/tests/stream-core.test.ts`, row of this
name in `fixtures/stream-core/absorbed-drafts.cjs`). The other hosts: 8c-b.
