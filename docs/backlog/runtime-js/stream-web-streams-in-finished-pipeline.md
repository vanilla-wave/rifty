---
area: runtime-js
status: draft
title: "`stream.finished` / `stream.pipeline` over a WHATWG web stream on browser hosts: observe what a host stream shows, or Node's own web streams"
created: 2026-12-09
why: Node waits on a web stream's internal closed promise; a host ReadableStream/WritableStream shows its end only to its reader, so rifty refuses `finished(webStream)` and `pipeline(webStream, …)` with NotImplementedError where Node works (pnpm 11's bundled undici calls `finished` on every fetch response)
epic: node-streams-as-in-node
sources: [/home/user/rifty-npm-pnpm-research/real-pnpm-in-rifty.md, tools/node-parity-runner/cases/stream/finished-web-stream.test.ts, packages/isolate-host/tests/fixtures/streams-scenario/g-web-streams.cjs]
code: [packages/io/src/streams/pipeline.ts]
---

## Question

Which mechanism gives browser hosts Node's `finished`/`pipeline` over web streams — the user's choice
(manager, 2026-12-09: (A) here is not taken without (B), which belongs to the streams goal):

- (A) observe what a host stream shows: at the call, the `releaseLock` probe of an unlocked stream
  (`fetch/platform.ts` `inspect`: terminal or not); later, the `closed` of each reader taken through
  the public `getReader()` (prototype wrappers exist there); `values()`/`Symbol.asyncIterator`
  re-implemented over a public reader so `for await` is seen. Never seen: a stream read through
  `pipeTo`/`pipeThrough`/`tee` (internal readers), and a close or error with no reader at all — there the
  callback never fires (a hang by design). Estimated 150–250 lines plus an io ← runtime-js binding.
- (B) Node's own `internal/webstreams` as the guest's `ReadableStream`/`WritableStream`/`TransformStream`
  on browser hosts: Node's `kIsClosedPromise` exists, `finished`/`pipeline` are Node's (with 8c-b's core).
  Epic-scale; next to AL's choice (`stream-core-abort-listeners-host-event-target`) and the isolate's web
  streams ceiling (ADR-0557).

## Context

Today (PR t3/util-stream-small-gaps): `finished(webStream, cb)` throws
`NotImplementedError('stream.finished.webStream')`, its promise form rejects with it, and
`pipeline(…webStream…)` throws `NotImplementedError('stream.pipeline.webStream')` — before them a
`TypeError: stream.on is not a function` / `pipeline: argument must be a stream`. Pins: in-process
`tools/node-parity-runner/cases/stream/finished-web-stream.test.ts` (live Node v24.16.0: every
readable/writable/transform state finishes, callback 1 argument), `g-web-streams` rows on every host
(`packages/isolate-host/tests/stream-consumer-pins.ts`). compat streams.md `finished`/`pipeline` ❌ rows.

Isolate host: `new ReadableStream()` is itself the ceiling (`NotImplementedError: isolate-host.ReadableStream`,
ADR-0557); `finished` there is Node's own, so a guest web-stream polyfill reaches Node's `eosWeb`, which
reads the internal closed promise and throws `TypeError: Cannot read properties of undefined (reading
'promise')` — as Node does for the same polyfill (`runCode`, 2026-12-09, this branch).

What the A-versus-B choice needs, from reading (no build):
- pnpm 11.5.2 `dist/pnpm.mjs`: one `finished` over a web stream — undici `fetchFinale`
  (`finished7(internalResponse.body.stream, …)`, line 26768). Its callback only finishes resource timing and
  sets `request.done` (`processResponseEndOfBody` → `handleFetchDone` → `finalizeAndReportTiming`, lines
  26335, 26398): under (A) a callback that never fires costs pnpm nothing observable; today's loud throw
  ends the fetch. The body is read by undici's `fullyReadBody` → `body.stream.getReader()` (line 11958:
  `res.json()`/`res.text()`/`res.arrayBuffer()`, metadata — public reader, seen by (A)) and by
  `for await (const chunk of res.body)` (lines 76906, 109059, 109082: tarballs — seen by (A) only with
  `values()` re-implemented). No `pipeTo`/`pipeThrough`/`tee` over a response body found.
- Other callers passing a web stream: pnpm — `Duplex.fromWeb`/`Readable.fromWeb`/`Writable.fromWeb` in a
  bundled stream-argument normaliser (lines 38543, 38555, 38565: only when the caller hands a web stream);
  `pipeline2(this.body, …decoders)` (27282) is a Node stream. npm 11.21.3 tree: 3 sites, all off its registry
  path (minipass-fetch over `http`): `undici/lib/web/fetch/index.js:1101` (`finished`),
  `undici/lib/web/eventsource/eventsource.js:305` (`pipeline`), `node-gyp/lib/download.js:31`
  (`Readable.fromWeb`).

## PR-1 stream-object matrix observations (2026-12-11)

Measured against live Node v24.16.0 (`tests/integration/browser-stream-objects.test.ts` in-process, `tests/browser-unit/stream-objects.spec.ts` COI Workbench, `tests/no-coi/stream-objects.spec.ts` no-COI SDK; `main` `5b0b9550e`):

- **In-process `today` (hand-written `@riftydev/io` core):** 67 of 78 cells differ from Node (`ReadableStream` 22/26, `WritableStream` 24/26, `TransformStream` 21/26) — beyond `finished`/`pipeline`, gaps cover `predicates` (`isReadable`/`isWritable`/`isDisturbed`/`isErrored`), `pipeInto`, `addAbortSignal`, `writableToWeb`/`readableToWeb`, `compose*`, `Duplex.from*`/`pair*`, and `Readable.from`.
- **Silent data-loss defect on `main` today (`fromEnd stream/web.ReadableStream`):** `Duplex.from(readableStream).end('F', cb)` returns `cb null` (`writable=true`, `todayForbidden: false success`) where Node v24.16.0 returns `cb ERR_STREAM_WRITE_AFTER_END [error ERR_STREAM_WRITE_AFTER_END]` (`writable=false`), silently dropping written bytes.
- **Browser hosts (Chromium native WHATWG `ReadableStream`/`WritableStream`/`TransformStream`, lacking Node's `Symbol.for('nodejs.webstream.*')` internal slots):** under Node's generated stream core (`8a`), in-process passes 26/26 per class (Node's own `stream/web`), whereas Chromium native web streams fail on `finished`, `addAbortSignal`, `predicates`, and `composeInto`.

## Challenge

challenge: 2026-12-09 — not run (factual capture; the choice is the user's)
