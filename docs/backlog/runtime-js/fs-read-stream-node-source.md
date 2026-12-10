---
area: runtime-js
status: draft
title: fs.ReadStream is Node v24.16.0's from lib/internal/fs/streams.js over the core, reading by fd on every host
created: 2026-11-25
why: Today's fs.ReadStream is a hand-written EventEmitter (no for await, a late listener reads nothing, isolate fails at the first read); Node's over route B's core equals Node on the read rows
epic: node-streams-as-in-node
sources: [docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md, docs/backlog/epics/node-streams-as-in-node/reference/results/m4-readstream.txt, docs/backlog/epics/node-streams-as-in-node/reference/results/route-b-9r/c-for-await.txt]
---

## Context

Unit 9r (map). Stands on 8c (8a–8c), 1, 4, 4b and 7 (map §Row ownership). In Workbench, `for await`
over 16 MiB on route B takes 21 s, against Node's 11 ms (`results/chromium-d/`): that is the 4b edge. The file holds both classes; it is loaded whole and only
`ReadStream`/`createReadStream` are wired, `fs.WriteStream` stays today's class until 9w. Measured in-process (product bindings, today's WriteStream; `results/route-b-9r/`):
- carrier 8/10 programs = Node;
- `c-graceful-fs` fails on today's write class exactly as today;
- `c-unzip-stored` changes in this window, declared and pinned: today it exits 0 with a silently
  empty directory; on 9r it exits 1 with `TypeError: Class constructor FileWriteStream cannot be
  invoked without 'new'`;
- `c-transform-big` through today's WriteStream keeps Node's backpressure (in-flight 65536).

The window rows are in map §Regression risk.
Goes with the replacement: `ChunkDecoder` (`packages/runtime-js/src/builtins/fs-streams.ts`) — its own
name table and remainder carry for the `encoding` option (output = Node today); Node's `ReadStream` decodes
through `StringDecoder` (unit 1, PR #462 review N3).
Acceptance: `m4` and the read rows of `m2`/`m3` = Node on every host; carrier read programs = Node;
PR #437's cases; the isolate `ReadableStream` wall gone (absorbs #437, conditional).
- Streams carrier (PR #467): Workbench `m4` row «timers run during an fs.read(fd) loop over 16 MiB (the fd source alone)» takes about 11.6 s and stably prints `ticks>0=false`; its pin holds today's timer starvation. Changing it updates that pin (`tests/browser-unit/streams-scenario.ts`), with the reason.

## Open findings (review round 4)

Carried verbatim from the manager's review of PR #450, round 4 (2026-11-25); owner = this unit. They close when the unit is taken into work, by its own contract and review.

- B5 (owner 9r): «… окно 9r: `c-unzip-stored`, m3 `instanceof Stream`. Формула: «закреплены на исходе своего окна (колонка окна), изменения относительно сегодняшнего перечислены и объявлены»».
- B4 (owner 9w, 9r): «правило не учитывает тики таймера (B4: `createWriteStream`/fd 256×64 KiB с `setInterval(0)` — Node `true`, сегодня in-process `true`, B `false` → **ребро 9w ← 4 реально, верни**; Workbench read stream тоже нуждается в 4)».

## Challenge

challenge: 2026-11-25 — none (child of a goal; premise in goal §Challenge)

Isolate, unit 9-i (2026-12-01, unit 9-i, PR #516): the isolate's rows of this item are delivered there, with
9w's; what is left here is the browser hosts'.

FileHandle (2026-12-09): `fh.createReadStream`/`createWriteStream`/`readLines` reach `fs.ReadStream`/`WriteStream` with `{ fd: handle }`; on browser hosts that is `NotImplementedError('fs.create*Stream.fd')` until this item lands (listed in `runtime-js/fs-filehandle-named-gaps`).

Evidence, real pnpm 11.5.2 (report W13, `/home/user/rifty-npm-pnpm-research/real-pnpm-in-rifty.md`; 2026-12-09):
pnpm's `streamReadFirstYamlDocument` (`dist/pnpm.mjs:129536`) iterates `createReadStream(lockfile)`.
Program `probe/readstream-iter.mjs` (missing file, `it = stream[Symbol.asyncIterator](); await it.next()`,
an `'uncaughtException'` listener): Node v24.16.0 `next rejected ENOENT`, `still alive`; rifty in-process
(this branch) `TypeError: stream[Symbol.asyncIterator] is not a function`, and in pnpm the stream's
ENOENT `'error'` then escapes as an uncaught exception (exit 1 after "done"). This unit's Node class
delivers both on browser hosts.
