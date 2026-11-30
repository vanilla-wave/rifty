---
area: toolchain-build
status: draft
title: An in-realm parity case that needs more than the 1 s drain cap has no declared bound
created: 2026-11-30
why: A program whose rifty run outlasts 1 s after its entry returns cannot be an in-process parity case, so PR #496 skips three of its programs there.
sources: [https://github.com/vanilla-wave/rifty/pull/502, https://github.com/vanilla-wave/rifty/pull/496]
code: [tools/node-parity-runner/src/run-in-rifty.ts]
---

## Question

May an in-realm case outlast the runner's 1 s drain cap, and what then tells a program's own finite
wait from rifty waiting for something Node delivers at once?

## Context

Not physical-worker kinds: their cap does not count children's runs (PR #502).

PR #496's `g-child-stdio` (`cjs`), `g-http`, `g-net-server` (`http`), no physical Workers, red at
~1.9 s: `drain cap (1000ms) … (4 / 1 / 1 active ref(s))` (2026-11-29, main `e4e5feaa9`). Most of the
measured wait is not the programs' own. PR #502 review round 1, WSL2, Node v24.16.0 (the copies at `96a3c9883`;
two of the three have since diverged from #496's head `3bd6923c2`):

| program | Node | rifty, 120 s cap | `TIMEOUT` rows, Node / rifty |
|---|---|---|---|
| `g-child-stdio` | 1.15 s | 41.7 s | 0 / 4 (10 s each) |
| `g-http` | 1.34 s | 26.5 s | 0 / 8 (3 s each) |
| `g-net-server` | 0.64 s | 7.7 s (rows not read) | 0 / not read |

One option was built and taken out of PR #502 (`b5ac31a2f`, `longRunning?: true`): one fixed 120 s cap
for a marked case, refused on physical kinds. Against it: any case author may set it; nothing
compares with Node's time, so a rifty delay that leaves the output unchanged turns green; its tests
cost 76 s of the unit project. Raising the cap per case was ruled out earlier (a number next to the
program's own duration).

Open: whether such a case belongs on the in-process host at all; whether a bound may come from the
Node run; which rifty waits behind the `TIMEOUT` rows are defects of their own.

Owner: toolchain-build (parity runner). Trigger: #496's in-process skips, or the next in-realm case
that needs it.

## Challenge

challenge: 2026-11-30 — question capture; no premise critic (README §Challenge)
