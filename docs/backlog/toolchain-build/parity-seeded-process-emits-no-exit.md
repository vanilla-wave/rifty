---
area: toolchain-build
status: draft
title: The parity runner's seeded in-process process emits no 'exit', so a row recorded at 'exit' is missing there
created: 2026-11-30
why: what a program does in an 'exit' listener cannot be compared on the in-process host, so an exit-time fact (a child still running when its parent exits, a status set there) is pinned as missing
sources: [docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/README.md]
code: [tools/node-parity-runner/src/run-in-rifty.ts]
---

## Question

May the seeded in-process process emit `'exit'` when its run ends, and where: before the drain's settlement,
after it, or only for a case that asks?

## Context

`installSeededProcessMode` (`run-in-rifty.ts`) builds a `NodeProcess` whose run the harness ends itself: no
`'exit'` is emitted. Probe, 2026-11-30, branch of PR #496, in-process: `process.on('exit', (c) => console.log('exit', c)); console.log('body')`
— Node v24.16.0 `body`, `exit 0` (3 of 3); rifty, seeded (`stdin: []`) `body` (3 of 3). The default mode is the
host's real process, so its `'exit'` is the host's (traps: parity-runner-in-process).

Effect: `g-child-release`'s line `…: parent exits => child running` (Node, Workbench, SDK) is missing in-process;
its pin names this item. `cases/fs/io-turn-replaced-bind` already declares the same (its test comment).

## Challenge

challenge: 2026-11-30 — question capture; no premise critic (README §Challenge)
