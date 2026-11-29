---
area: runtime-js
status: draft
title: An async fs call whose setImmediate throws leaves its process-end step registered, and the process end throws ReferenceError
created: 2026-11-29
why: "A throw from `setImmediate` inside `ioTurn` leaves `end` in the in-flight set with `turn` uninitialized: the process end throws `ReferenceError: Cannot access 'turn' before initialization` and exits 1 where Node exits 0"
sources: [tests/integration/node-streams-differential/programs/p1-intrinsics-replaced.cjs, tests/integration/node-streams-differential.test.ts]
code: [packages/runtime-js/src/builtins/fs-io-turn.ts, packages/runtime-js/src/builtins/fs-io-submitted.ts]
---

## Context

Stream core 8a differential (PR #471 review round 2, N8; 2026-11-29, main `7dca73539`, Node
v24.16.0, in-process), row `p1-intrinsics-replaced: Function.prototype.bind throws`: a guest
replaces `Function.prototype.bind` with a throwing function, then opens an `fs.ReadStream`.
`ioTurn` (`fs-io-turn.ts`) runs `inFlight.add(end)` before `const turn = setImmediate(…)`;
`setImmediate` (`timers.ts`) stores the immediate, then `keepaliveRef()` → `keepaliveState()`
(`internal/event-loop-keepalive.ts`), whose first creation in the realm reads `setTimeout.bind` live,
throws the guest's error before the host turn is scheduled. The executor's throw rejects the
call (the row prints Node's text, `threw replaced bind called`), but `end` stays registered (and the
stored immediate is never scheduled). At the process end `completeSubmittedIo()` (`fs-io-submitted.ts`)
calls it → `clearImmediate(turn)` → `ReferenceError: Cannot access 'turn' before initialization`:
exit 1 with that stderr, Node exit 0, empty stderr. Any throw out of `setImmediate` after `end` is
registered does the same; the live `bind` read is only today's trigger (that class:
`runtime-js/post-guest-paths-use-replaceable-intrinsics`).
Reproduce: the row alone, `node --import tsx tests/integration/node-streams-differential/rifty-core.mts <spec>`
as the differential's harness builds it, or the differential itself (the row's exit/stderr pinned to
this item).

Fix assigned by the manager (2026-11-29) to PR #472's author (same file). The pin turns red when
main has the fix; PR #471 then drops it.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
