---
area: runtime-js
status: draft
title: The isolate guest's node:stream runs Node v24.16.0's generated stream core, and every other host keeps today's streams
created: 2026-12-01
why: the office libraries run in the isolate and wait for Node's stream core there (exceljs reading xlsx through fs streams, pdfkit through zlib); browser hosts cannot take the core before their abort-listener mechanism is chosen, and the isolate has no such question
epic: node-streams-as-in-node
sources: [docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, docs/backlog/epics/node-streams-as-in-node/map.md, docs/backlog/runtime-js/stream-core-node-sources.md, docs/backlog/runtime-js/stream-core-node-sources-unwired.md, docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md]
---

## Context

Unit 8c-i of goal node-streams-as-in-node (map item 8c-i). The user's order, 2026-12-01 (goal
§Decisions): the core is wired in the isolate first; Workbench and SDK keep today's hand-written
streams until AL's mechanism is chosen. Split off `runtime-js/stream-core-node-sources` (now 8c-b),
whose text still holds the isolate rows named below. Stands on 8a (PR #471), 8b, 1, 2, E, 7.

Boundary — the manager, 2026-12-01. The unit's author compiles the contract from it and may show a
line wrong by measurement; a line that cannot hold is reported to the manager, not worked around:

- Only the isolate guest's realm changes. There `node:stream`, `stream/promises` and every stream the
  guest runtime builds itself are the generated core of 8a over rifty's bindings.
- One realm, one core: no realm holds both (an `instanceof` across them is false). The isolate guest
  bundle carries no hand-written core after this unit, shown by its contents.
- Every other artifact is unchanged — in-process (the parity runner), Workbench, SDK: the same bytes,
  or the same rows where bytes cannot be compared. `packages/io/src/streams`, its tests and ADR-0353's
  callable constructors stay until 8c-b.
- Which core a bundle takes is one selection point at build; no switch a guest can reach. If it cannot
  be made without changing another host's artifact, the author stops and reports.
- The parity runner keeps today's core, so it does not prove the isolate's. The isolate's proof is:
  8a's CI differential (Node's bindings = rifty's), the isolate rows of the carrier and matrices
  (`packages/isolate-host/tests/streams-scenario.test.ts`), 8b's isolate guard rows, the isolate corpus
  and library tests. Whether parity `cases/stream` also run on the isolate build is this unit's to
  settle (S7 of 8c-b's «Open findings»).

To compile into acceptance:

- 8b's isolate rows: no guard changes; each isolate pin owned by `runtime-js/stream-core-node-sources`
  (9 keys) moves to Node's value, or is re-owned in review with its reason;
- the isolate rows of `m1`–`m3`, `m6`–`m8` and the hook matrix equal Node; unit 7's leftovers: `m7`
  11/11, `m9`'s `pipeline`/`finished` options rows, `m10` rows 1 and 3;
- the 8c window in the isolate (map §Regression risk, windows): `c-unzip-stored`,
  `c-pipeline-asyncgen`, `m4` `Readable.from(fs.ReadStream)`, `w1` pinned on the window's outcome;
- the guest's own stream consumers (`ceiling-zlib.ts`, `egress-net.ts`, `egress-http.ts`, process
  stdio, today's fs stream classes) on the new core, one normal and one error/destroy row each;
- `new Readable({ encoding: 'UTF-8' }).readableEncoding` and `require('stream').toString()` (8c-b's
  text) in the isolate;
- errors of the core whose text is lost with no function in `Error.prepareStackTrace`: declared
  (`runtime-js/node-source-error-text-lost-without-stack-hook`, decision of 2026-12-01), pinned;
- the absorbed drafts (map §Absorption) stay for 8c-b: this unit runs each repro in the isolate and
  notes the outcome in the draft;
- compat: the isolate's page states its core; stream rows that now differ by host say so;
- cost, reported, no budget (the user: «пока нет, оптимизируем отдельно»): `guest.js` bytes, a warm
  `runCode('1')`, the memory limit at which a run starts, each against main;
- owed to the user at close (`runtime-js/next-tick-order-as-node` Decisions, 2026-11-29): whether the
  carrier programs and the office libraries observe the nextTick-order difference once the core is
  wired in the isolate.

Not this unit: `ServerResponse.write`, `PortRegistrySocket`, the Workbench bundle's identifier
renaming, `check:es-floor`'s Chromium lists, the bundle caps of browser artifacts, AL,
`toolchain-build/worker-bundle-shared-runtime-dedup` — 8c-b. `fs.ReadStream` from Node's source — 9r.

## Challenge

challenge: 2026-12-01 — none (child of a goal; premise in goal §Challenge)
