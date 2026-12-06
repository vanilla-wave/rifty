---
area: distribution
status: draft
title: Isolate host — in async-wasm.test.ts the status loop's NATURAL_EXIT round and the drain's idle confirmation each mask the other's removal
created: 2026-12-06
why: Removing either mechanism alone reds no async-wasm row, only both (38 red), so no row there guards either on its own; the status loop may be machinery that path is deliverable without.
sources: [docs/backlog/distribution/isolate-host-unhandled-rejection-lost-to-gc.md, docs/backlog/runtime-js/late-unhandled-rejection-drain.md, docs/adr/runtime-js/0445-dispatch-node-process-lifecycle-events-before-terminal-handling.md, docs/public/compat/isolate-host.md]
code: [packages/isolate-guest/src/guest/entry.ts, packages/isolate-host/src/child/main.ts, packages/runtime-js/src/internal/event-loop-keepalive.ts, packages/isolate-host/tests/async-wasm.test.ts, packages/isolate-host/tests/corpus.ts, packages/isolate-host/tests/parity.test.ts, packages/isolate-host/tests/sandbox-acceptance.test.ts]
---

## Context

Two mechanisms give isolated-vm's post-task unhandled-rejection report (`TaskEpilogue` → `onUnhandledRejection`
→ `deliveries.rejection`) a later host task to land in before the run's status is read:

- status loop: guest `status()` answers `NATURAL_EXIT` on its first call and after every delivery
  (`isolate-guest/src/guest/entry.ts` `status`, `quiet = false` in `deliveries.rejection`); the host asks again as
  its own task (`isolate-host/src/child/main.ts` `while (code === NATURAL_EXIT)`). PR #486.
- drain idle confirmation: `awaitDrain` settles only when a second macrotask still sees zero refs and no rejection
  (`runtime-js/src/internal/event-loop-keepalive.ts` `idleConfirmed`; ADR-0445 rule 7, written for Chromium's
  `unhandledrejection` task, shared by every host).

Evidence, full `async-wasm.test.ts` per mutant, linux-x64 WSL, Node 24.16.0, isolated-vm 7.0.2, 2026-12-06 (PR #551:
author's counts; reproduced by its round-1 review with these diffs, held file and `main`'s unheld file alike):

| mutant | red |
|---|---|
| `status()`: `if (!quiet)` → `if (false)` | 0 |
| `awaitDrain` `tick`: `if (idleConfirmed)` → `if (true)` | 0 |
| both | 38 (every row ending in an unhandled rejection but the 50 ms timer's, `exec` and `runCode`) |

Guarded outside this file:

- idle confirmation: `runtime-js` `event-loop-keepalive-late-rejection.fault.test.ts` (seam `scheduleMacrotask`)
  reds on the second mutant (PR #551 round-2 review, temp copy: `expected 'resolved' to be
  'rejected:late-rejection'`); browser-unit carriers `fatal-rejection`, `rejection-only-handler`
  (`runtime-js/late-unhandled-rejection-drain`).
- status loop: by the code (not run), a rejection made in an `'exit'` listener at a natural exit is made after
  `awaitDrain` settled (`entry.ts` `runToExit`: drain → `beginNodeProcessNaturalExit` → `NATURAL_EXIT`), so only a
  status round can deliver it — PR #486's subject. Carriers vs live Node: `parity.test.ts` runs these `corpus.ts`
  rows in `runCode` only, twice (`allowSharedArrayBuffer` unset and `true`): `reject-in-exit-listener`,
  `async-throw-in-exit-listener`, `reject-in-then-in-exit-listener`, `reject-in-exit-listener-` + `twice`,
  `before-another-listener`, `output-after`, `exit-code-preset`, `exit-code-zero`, `exit-code-in-microtask`,
  `caught-from-timer`, `timer-armed`, `unhandled-rejection-listener`, `unhandled-rejection-listener-exit-code`,
  `unhandled-rejection-listener-rejects`, `uncaught-exception-listener` (not carriers: `-caught`,
  `-caught-in-microtask` handle it; `-after-fatal`, `-after-exit`, `-then-exit-in-microtask` end before Node processes
  it, `corpus.ts` comment); its «a gap that rejects in an 'exit' listener» rows (`runCode`); `exec`:
  `sandbox-acceptance.test.ts` «a natural exit's 'exit' listeners: a rejection, its listener, a later exitCode»
  (`natural-exit-faults.test.ts` only as an endless program). Whether they red on the first mutant: not tried.

Owner: distribution (isolate host) for the status loop; runtime-js for the idle confirmation. Trigger: next change
to the rejection delivery path or to `awaitDrain`'s idle rounds.

Dedup 2026-12-06: no item on guarding these two separately (searched «NATURAL_EXIT», «idle confirmation», «status
loop», «idleConfirmed» in `docs/backlog`, `docs/process/traps.md`); neighbours
`distribution/isolate-host-unhandled-rejection-lost-to-gc` (the mutant results), `runtime-js/late-unhandled-rejection-drain`
(rule 7's carriers), `distribution/isolate-host-rejections-delivered-one-per-task`,
`runtime-js/node-eval-unref-timer-fires-during-drain` (the idle confirmation's cost); no `docs/adr/README.md`
§Declined concepts row.

## Question

Decided order (manager, PR #551, 2026-12-06), for the async-wasm continuation's report (a rejection made in a
continuation V8 runs from its own task):

1. Is there an order of events in which only one of the two delivers it? Force it through a seam at the owner's
   outer boundary (host ↔ guest status call; `awaitDrain`'s `scheduleMacrotask`) and get a RED for each mechanism
   removed alone.
2. Such an order exists for both → each gets its own row in the isolate-host lanes.
3. No such order for one of them → on this path it is redundant; it goes (`AGENTS.md` §Simplicity) only if its
   carriers above do not need it either — the idle confirmation's do (RED above); the status loop's are untried.

## Challenge

challenge: 2026-12-06 — finding capture; no premise critic (README §Challenge)
