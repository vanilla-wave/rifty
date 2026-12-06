---
area: distribution
status: draft
title: Isolate host — the status loop's NATURAL_EXIT round and the drain's idle confirmation each mask the other's removal in async-wasm.test.ts
created: 2026-12-06
why: Removing either mechanism alone reds no row, only both (38 red), so neither is guarded on its own; one may be machinery the contract is deliverable without.
sources: [docs/backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc.md, docs/adr/runtime-js/0445-dispatch-node-process-lifecycle-events-before-terminal-handling.md, docs/public/compat/isolate-host.md]
code: [packages/isolate-guest/src/guest/entry.ts, packages/isolate-host/src/child/main.ts, packages/runtime-js/src/internal/event-loop-keepalive.ts, packages/isolate-host/tests/async-wasm.test.ts]
---

## Context

Two mechanisms give isolated-vm's post-task unhandled-rejection report (`TaskEpilogue` → `onUnhandledRejection`
→ `deliveries.rejection`) a later host task to land in before the run's status is read:

- status loop: guest `status()` answers `NATURAL_EXIT` on its first call and after every delivery
  (`isolate-guest/src/guest/entry.ts` `status`); the host asks again as its own task (`isolate-host/src/child/main.ts`
  `while (code === NATURAL_EXIT)`). PR #486.
- drain idle confirmation: `awaitDrain` settles only when a second macrotask still sees zero refs and no rejection
  (`runtime-js/src/internal/event-loop-keepalive.ts` `idleConfirmed`; ADR-0445 rule 7, written for Chromium's
  `unhandledrejection` task, shared by every host).

Evidence (PR #551 author's mutants, full `async-wasm.test.ts` per mutant, linux-x64 WSL, Node 24.16.0,
isolated-vm 7.0.2, 2026-12-06): status loop's `NATURAL_EXIT` round removed alone — 0 red; idle confirmation
removed alone — 0 red; both removed — 38 red (every held row but the 50 ms timer's; the same 38 as the unheld file).
Held and unheld rows alike, so not an effect of PR #551's holding. Commands/diffs of the mutants: PR #551 body
(not re-run here).

Owner: distribution (isolate host) for the status loop; runtime-js for the idle confirmation, whose Chromium
purpose (ADR-0445 rule 7) is outside this file's lanes. Trigger: next change to the rejection delivery path or
to `awaitDrain`'s idle rounds.

Dedup 2026-12-06: no item on guarding these two mechanisms separately (searched «NATURAL_EXIT», «idle
confirmation», «status loop» in `docs/backlog`, `docs/process/traps.md`); neighbours
`distribution/isolate-host-unhandled-rejection-lost-to-gc` (mutant results also listed there),
`distribution/isolate-host-rejections-delivered-one-per-task`, `runtime-js/node-eval-unref-timer-fires-during-drain`
(the idle confirmation's cost); no `docs/adr/README.md` §Declined concepts row.

## Question

Decided order (manager, PR #551, 2026-12-06):

1. Is there an order of events in which only one of the two delivers the rejection? Force it through a seam at
   the owner's outer boundary (host ↔ guest status call; `awaitDrain`'s `scheduleMacrotask`) and get a RED for each
   mechanism removed alone.
2. Such an order exists for both → each gets its own row (isolate-host lanes; the idle confirmation's Chromium
   row too, if its owner's suite lacks one).
3. No such order for one of them → that one is machinery the contract is deliverable without and goes
   (`AGENTS.md` §Simplicity) — for the idle confirmation only after its Chromium purpose is checked the same way.

## Challenge

challenge: 2026-12-06 — finding capture; no premise critic (README §Challenge)
