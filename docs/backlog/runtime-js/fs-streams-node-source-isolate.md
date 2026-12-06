---
area: runtime-js
status: ready
title: The isolate guest's fs.ReadStream and fs.WriteStream are Node v24.16.0's lib/internal/fs/streams.js, both sides at once
created: 2026-12-01
why: Node's stream core over rifty's hand-written fs classes is not shippable in the isolate (a false success, a hang and a lost error per state of the stream), and exceljs, pdfkit, graceful-fs and unzipper read and write files through them
epic: node-streams-as-in-node
sources: [docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, docs/backlog/epics/node-streams-as-in-node/map.md, docs/backlog/runtime-js/fs-read-stream-node-source.md, docs/backlog/runtime-js/fs-write-stream-node-source.md, docs/backlog/runtime-js/stream-core-node-sources-isolate.md]
code: [packages/isolate-guest/scripts/node-stream-core.mjs, packages/isolate-guest/src/guest/node-fs-streams.ts, packages/isolate-guest/src/guest/open-file.ts, packages/isolate-host/tests/fs-streams.test.ts]
---

## Context

Unit 9-i of goal node-streams-as-in-node (map): 9r and 9w for the isolate guest, both at once, the manager's split of
2026-12-01. Stands on 8c-i (PR #516, merged adjacent), 1, 2, 4, 4b, 7. Not on 4c, P, 5 or the OPFS
guard (§Not here).

Why both at once: Node's core duck-types an object with no stream state. Over rifty's classes on #516's head, the lifecycle
table below holds 262 hangs and 200 false successes that Node does not have (2026-12-01, 4085 cells); accessors alone leave
hangs and false successes (#516's review), and neither is declarable (`fault-classes.md`).

## Acceptance

Oracle: live Node v24.16.0, the same program as `node <file>`; whole outcome. A row that is not Node's is named with its value
and owner, and is red when it turns equal. Tests: `isolate-host/tests/fs-streams.test.ts` unless named.

1. **Selection.** `isolate-guest/scripts/node-stream-core.mjs` (#516's point, no other): `./fs-streams.ts` as `fs.ts` imports it →
   `node-fs-streams.ts`; the generated text, its manifest and 8a's bindings unchanged. Unmet path or export fails the build; no
   hand-written fs stream in the bundle (`stream-core-selection.test.ts`). The realm's `fs` carries `lib/fs.js`'s four accessors
   (`fs.ReadStream = …` reaches `createReadStream`), `FileReadStream`/`FileWriteStream` included. → ADR-0575, I4, I5
2. **Other hosts.** Proven as 8c-i's item 2: every `dist` byte-identical to the base but the guest bundle, its copy and their
   notices; no file another host imports changed. → ADR-0575
3. **Lifecycle** (`fixtures/fs-streams/lifecycle.cjs`): 43 states × 48 operations of `fs.WriteStream`, 43 × 47 of `fs.ReadStream`:
   outcome, landed bytes and whether they are in the file, the object's events in order, final state, the file. Every cell Node's,
   or a web-stream ceiling (86, loud), or one of 12 that differ by the tick order alone: each equals live Node with rifty's ticks,
   run in the test. Over every cell, whoever owns it, the tokens false success, success before effect, hang: none but six hangs of
   that order. No clock decides a cell. → I4, I5, I7
4. **Classes** (`classes.cjs`): names, `length`, text and descriptors of both classes and their prototypes; every call shape (`new`, without,
   `apply`, `extends`, a legacy subclass, `open` overridden as graceful-fs does); option errors; pinned: `Buffer` path, `FileHandle`. → I4, I5
5. **Batches and flush** (`batches.cjs`): bytes, positions, callback order and arguments of a batch, at a start, appended, over a
   fd mid-way, short, failing after a short one, on a bad or read-only fd; `flush`, its file renamed or removed in `'finish'`; a program
   that replaces `fs` members. `writev` and `fsync` are bound for these streams alone; unit 5 deletes the two bindings and their three
   pinned rows. What the streams reach of the shared `fs` (`shared-fs.cjs`: a zero-length write, a short write, an appending fd's offset)
   is red until `t3/fs-fd-write-cp-as-node` merges: this unit does not merge before it. Streams over fd 0, 1, 2 (`fds.cjs`): Node's or loud. → I5, I10
6. **The window rows and the carrier.** `w1`, `m2`–`m5` wholly Node's (`stream-core.test.ts`); the 10 carrier programs are
   Node's with their files (`streams-scenario.test.ts`), among them exceljs reading xlsx and csv from a file, `c-unzip-stored`, `c-graceful-fs`. → I4, I5, I8
7. **Absorbed drafts** (`drafts.cjs`, 34 rows) and PR #437's and #434's cases (`read-stream*`, `write-stream-close`) as Node-oracle
   programs; the 12 parity cases over an fs stream outside `cases/stream`. The outcome is noted in each draft. → I4, I5
8. **A descriptor whose file is changed under it** (`open-file.cjs`, 16 changes and none × 16 moments: both streams open and mid-way,
   twelve calls by descriptor, sync and callback; each differing row pinned whole, the directory included): in place (append, truncate, rewrite, `copyFile` over, a write by another descriptor, `utimes`, renamed away and
   back) Node's; no file there, another file there, or a `cp` over it (3 forms × 16: Node unlinks first): `ENOENT` from then on, at
   `fs-fd.ts`'s `onFdFile` (PR #520's point), in the I/O turn, the other file's bytes neither given nor touched. Two exact-once anchors at
   the guest's build: `fs.ts`'s `openSync` and `onFdFile`. On a templated sandbox too. → I4, I5
8b. **Midway** (`fs-stream-midway.test.ts`, `midway.cjs`): who waits × what interrupts × when × `emitClose`/`autoClose`, both
   sides, the lists derived from the branches of Node's `end-of-stream.js`, `pipeline.js`, `destroy.js`, `add-abort-signal.js`,
   `fs/streams.js` (its header): 22 264 cells, Node's, or listed and equal to live Node with rifty's ticks; no hang, no false success.
   **PR #516's outside review** A–H, the states its table never reached, `end-of-stream` and `readable-stream` 3 and 4 (`review.cjs`): Node's. → I4, I5
9. **Open flags** (28 × 3 targets × 2 classes) and **a program's end** around a stream (15: uncaught, natural exit, `exit()`, a throw in a
   listener): Node's, or loud with its owner. → I4, I5
10. **8c-i's tables.** E2's `fs.WriteStream.prototype` members deleted; in `stream-objects` both classes are `core`; `p1` runs its fs stream
    again (15 rows of rifty's `fs` reading intrinsics live, loud, `runtime-js/post-guest-paths-use-replaceable-intrinsics`); 8b's guards unchanged;
    the exit differential and the before-exit programs. No row #516 has equal is lost. → I3, I7
11. **Cost**, under the lock: `guest.js` bytes; `limits.test.ts`; warm `runCode('1')`; a sync call by descriptor; bursts and batches in time
    and memory. → ADR-0575
12. **Static.** compat, ADR-0575/0576 notes, changelog, `check:arch`. → ADR-0575

A line that cannot hold is reported to the manager.

## Parity cases

Items 3–9's programs, run by live Node in the test. RED on #516's head, 2026-12-01: lifecycle 0 of 4085 equal (its classes have no `closed`);
the carrier 9 of 10 pinned; `drafts` 34 of 34, `classes` 90 of 92.

## Not here

Public `fs.writev`/`fsync` (unit 5); `FileHandle` (`runtime-js/fs-promises-filehandle`); open-file handles
(`runtime-js/fs-fd-keeps-the-opened-file`); the browser hosts (9r, 9w); positional writes by range (4c: the memory store's fd write is
quadratic by copy, as before); tick order; web streams; zlib. What 9r/9w ask and does not apply: 4b/4c/P are Workbench RPC and publication
costs, the durability guard is OPFS's, the timers rows are unit 4's, done.

## Out of scope

A descriptor that lost its file (`ENOENT`, compat `isolate-host.md` ⚠️); `fs.openSync.O_SYNC`; web-stream ceilings.

## Decisions

- 2026-12-01 — the manager: both sides at once, #516 and this unit merge adjacent; the design; a replaced open file is loud in the guest
  alone, by two anchors at its build (reversible); `writev`/`fsync` private to the streams; ≈ +0.6 µs a sync call by descriptor
  accepted, no counter in the store; four bugs of the shared `fs.ts` the streams reach are a PR of their own (`t3/fs-fd-write-cp-as-node`),
  merged before; a read stream over fd 0 is a named gap; the 12 tick-order cells pinned with the Node-with-rifty's-ticks column live. Whether the six hangs ship
  is the user's (`runtime-js/next-tick-order-as-node`).
- 2026-12-06 — the manager: one mechanism with PR #520's mark; author: the point is `fs-fd.ts`'s `onFdFile` and the answer its `ENOENT`
  (the descriptor has lost its file), not a named gap of its own — reversible, a temporary exception of the manager's.
- 2026-12-01 — author: a batch goes through the program's own `fs.write`, so a program that replaced the members it found (`fs.open`, `fs.write`,
  `fs.close`) keeps its descriptors; Node calls `fs.writev` there (pinned row, unit 5).

## Challenge

challenge: 2026-12-01 — none (child of a goal; premise in goal §Challenge). The contract: one fresh critic, by measurement, 11 findings
and 10 holes in the proof. Fixed here: `fsync` asked the path; the program's `fs` was not the one its members saw; a batch that is no view;
fd 0 silent; the open-file rows checked parts; `cp`, callback calls and standard descriptors had no rows; failure detection missed shapes.
Shared `fs`, its own PR: zero-length writes, `cp` in place, a non-integer position, an appending fd's offset. Named: fd 1/2 at close, the
tick-order hangs (two of them were loud on main).
