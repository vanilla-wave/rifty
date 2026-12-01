---
area: runtime-js
status: draft
title: "Node's stream core and io's generated `events` each carry their own `internal/errors`"
created: 2026-12-01
why: "`internal/errors` is one module per environment in Node; rifty's two generated sets select their own statements of it, so the `AbortError` of `events.once(…, { signal })` is not an instance of the `AbortError` of `stream.addAbortSignal`"
sources: [tests/integration/node-streams-differential/bindings-vs-node.mts, docs/adr/runtime-js/0580-node-events-is-node-v24-16-0-s-lib-events-js-generated-with-keepnames-on-every-host.md, docs/adr/runtime-js/0581-one-realm-owner-of-error-preparestacktrace-node-s-default-hook-and-one-kisnodeerror-per-realm.md]
code: [packages/io/src/events/generated/node-events.js, packages/io/src/streams/node/generated/node-streams.js]
---

## Context

PR #471 review round 5, N1 (2026-12-01, Node v24.16.0). In-process, the unwired stream core over rifty's
bindings and rifty's `events`: the `AbortError` of `events.once(new EventEmitter(), 'x', { signal:
AbortSignal.abort() })` and the one `addAbortSignal(AbortSignal.abort(), readable)` destroys with have two
different constructors; in Node they have one. Declared in `bindings-vs-node.mts` (`DECLARED`: red when
it is no longer observed).

The two sets: `events/generated/node-events.js` and `streams/node/generated/node-streams.js` each hold a
selection of `lib/internal/errors.js`'s statements. The classes are exported by neither set's public
module: a program reaches them through `error.constructor`. `kIsNodeError` is one per realm (ADR-0581).
Not measured: the same identity for the classes of `codes` (`ERR_*`); other generated sets with a selection
of that file; a library that compares error constructors. Reached by a program only when the core is wired
(8c-i, 8c-b).

## Question

One selection of `internal/errors` per realm (both sets bind to it), or two with the identity declared?
Both sets need different names and codes of it; `toolchain-build/node-source-generators-one-pipeline` holds
the generators' common steps.

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)

Isolate, unit 8c-i (PR #516): observable there since the core is wired — `events.once(…, { signal })`'s `AbortError` against
`addAbortSignal`'s: `constructor` and both `instanceof` false, Node true (pinned, `isolate-host/tests/stream-core.test.ts` `members`). An
`ERR_INVALID_ARG_TYPE` of each set has one `constructor`, as in Node.
