---
area: toolchain-build
status: draft
title: "`check:deferrals` counts a mention and a call the same, so a listed mention can become a call unseen"
created: 2026-12-01
why: "`ALLOWED` lists a file's raw deferrals by count with a reason that may say «no call»; a listed line that mentions `queueMicrotask` and then calls it keeps the count, and the gate stays green"
sources: [tools/checks/deferrals.mjs, docs/process/traps.md, docs/adr/distribution/0557-run-guest-code-in-a-disposable-child-process-holding-a-rifty-v8-isolate-isolated-vm.md]
code: [tools/checks/deferrals.mjs]
---

## Context

PR #471 review round 5, N4, reproduced 2026-12-01 (Node v24.16.0) on `rawDeferrals` of
`tools/checks/deferrals.mjs` over `packages/io/src/streams/node/bindings.ts` (listed: 3, «no call»):

- as committed: `'queueMicrotask',` · `queueMicrotask: global('queueMicrotask'),` ·
  `'internal/process/task_queues': () => ({ queueMicrotask: host().queueMicrotask }),` — 3;
- with the second line replaced by `queueMicrotask: globalThis.queueMicrotask(() => {}),`: 3, the second
  entry now `queueMicrotask(`.

`rawDeferrals` pushes a line's calls when it has any, else the line itself: one entry for a line with one call and for a line with only a mention; `checkDeferrals` compares the
number. An instance of trap `count-ratchet-lossy`. The header of the file lists what the scan cannot see; this is not in it.

## Question

Hold calls and mentions apart (separate counts, or the digest of `count-ratchet-lossy`), or say in the header
that it does not?

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
