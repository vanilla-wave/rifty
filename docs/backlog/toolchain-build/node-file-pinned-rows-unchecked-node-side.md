---
area: toolchain-build
status: draft
title: A pinned node-file row never checks that live Node still prints what it was pinned against
created: 2026-11-29
why: "`nodeFileVerdict` asserts a pinned row's rifty outcome equals its pin and differs from live Node, so a change on Node's side (a version bump, an oracle environment difference, an empty oracle) leaves the row green and the pin's claim unchecked"
sources: ["PR #491 outside review round 1, S1 (manager-relayed, 2026-11-29)", docs/backlog/runtime-js/next-tick-order-as-node.md]
code: [tests/browser-unit/fixtures/node-file-programs.ts, tests/browser-unit/fixtures/node-file-pins.json]
---

## Context

Fault class `frozen-assumption` (`docs/process/rules/fault-classes.md`). `nodeFileVerdict`
(`tests/browser-unit/fixtures/node-file-programs.ts`), for a pin other than `"node"`: rifty equals the
pin, and rifty differs from the live oracle. Nothing ties the oracle to the outcome the pin was taken
against.

Reproduced 2026-11-29 (main `b8008af5d` + PR #491; a script calling `nodeFileVerdict` with a minimal
`expect`): row `events-add-abort-listener-stop-propagation`, no-COI pin as rifty's outcome, Node's
stdout as recorded / replaced by `something else\n` / empty → the verdict passes all three. The
review's run on `next-tick-in-promise-job` (rifty held at `p1,t,p2,p3`, Node's line changed to
`p1,p3,p2,t`, then empty) passed the same way before PR #491.

PR #491 added an opt-in `NodeFileProgram.nodeStdout` (Node's recorded stdout; the verdict asserts the
live oracle equals it) and set it on its own `next-tick-*` rows only. Every other pinned row (fatal
diagnostics, `events-add-abort-listener-*`, fs rows; no-COI, COI, isolate pins) has none. Stderr and
exit status are not recorded for any row.

Dedup (2026-11-29): no item, trap or declined concept on the oracle side of node-file pins
(`docs/backlog` titles / `code:`, `docs/process/traps.md`, `docs/adr/README.md` §Declined concepts).

## Question

Record Node's outcome (stdout, stderr, status) for every pinned row and assert the live oracle
against it, or derive pins from a stored oracle snapshot regenerated on a Node bump? Owner:
toolchain-build. Trigger: a Node version bump, or the next pinned row a unit adds.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
