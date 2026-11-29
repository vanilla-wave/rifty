---
area: runtime-js
status: draft
title: Should the 30 s drain cap tell a finite wait from a loop that never drains?
created: 2026-11-29
why: The cap counts from drain start, so a run-to-completion child whose only pending work is one finite 45 s `setTimeout` is killed as a "hang" at 30 s, where Node runs it to its natural exit.
sources: [docs/adr/runtime-js/0152-child-realm-event-loop-drain-loud-fail-exit-contract.md, docs/public/compat/process.md, docs/backlog/toolchain-build/parity-runner-drain-cap-reds-under-load.md]
code: [packages/runtime-js/src/internal/event-loop-keepalive.ts, packages/kernel/src/worker-entry.ts, packages/workbench/src/workers/node-entry-bootstrap.ts]
---

## Question

ADR-0152 §4 and compat `process.md:32` ("a refed loop that never drains is force-killed") present
the cap as a net for a loop that never drains. `awaitDrain` rejects when `now() - start > capMs`,
`start` fixed at the drain's first call (`event-loop-keepalive.ts`); progress never moves it.
Should the product cap measure a stuck loop instead of elapsed time, and at what price?

## Context

Measured (2026-11-29, Node v24.16.0 host, `e4e5feaa9`, throwaway probe): kernel `runEntryLifecycle`
for a `serve:false` child, with the drain hook `installEventLoopKeepalive()` registers
(`() => awaitDrain()`), entry `setTimeout(…, 45_000)` → `{ threw: true, code: 1 }` at 30 003 ms,
stderr `child realm exceeded keepalive drain cap (30000ms) … (1 active ref(s))`, timer not fired.
Live Node `node -e "setTimeout(…, 45000)"`: fires at 45 043 ms, exit 0.

Who runs under the 30 s default today (code reading):
- `Infinity`: isolate guest (`isolate-guest/src/guest/entry.ts:316`); node-entry serve-capable
  programs and eval, `worker_threads` (`node-entry-bootstrap.ts:189`, `:203`).
- 600 s: no-COI commands (`no-coi-child-worker.ts:104`, `no-coi-project-command.ts:152`,
  `no-coi-toolchain-owner.ts:225`).
- 30 s default: a node-entry `program` launch with `nodeServe:false` (`node-entry-bootstrap.ts:209`).
  That means the execSync `node <script>` child (`recursive-runner.ts:119`), the owner's non-serve
  node executor (`owner-child-node-executor.ts:106`), and the no-COI child's inner entry
  (`no-coi-child-worker.ts:67`; whether its 30 s or 600 s drain decides first was not checked).
  Plus any `serve:false` kernel child of `kernel-worker-entry.ts` (drain hook `() => awaitDrain()`).

A rule derived in the parity-runner diagnosis (`toolchain-build/parity-runner-drain-cap-reds-under-load`,
not adopted): the cap fires only on a stuck loop. That means refs > 0, nothing self-ending pending
(a ref'd one-shot timeout or immediate, a live child), and no ref/unref event, consecutively for
the cap's length. A finite wait would then pass, while a do-nothing refed `setInterval` is still
caught (its firing changes no ref). The price is three product seams: a count of pending one-shot
timers in `timers.ts`, a ref/unref event counter in keepalive, and an `awaitDrain` option that
measures from the last progress.
Open: whether to change the cap's meaning, keep it and correct the compat wording, or raise it.
ADR-0152 §4's call, not this item's.

Owner: runtime-js (keepalive). Trigger: a user program killed at the cap while working, or the
next ADR-0152 revision.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
