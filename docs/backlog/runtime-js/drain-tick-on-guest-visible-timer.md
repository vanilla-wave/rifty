---
area: runtime-js
status: draft
title: The keepalive drain polls through rifty's guest-visible ref-counted setTimeout, so a guest's numeric clearTimeout sweep cancels it and the drain hangs past its cap
created: 2026-11-29
why: A run-to-completion child whose program clears timers by number never exits and never reaches the loud drain cap (ADR-0152 §4) — a silent hang where Node exits.
sources: [docs/adr/runtime-js/0152-child-realm-event-loop-drain-loud-fail-exit-contract.md, docs/backlog/toolchain-build/parity-runner-drain-cap-reds-under-load.md]
code: [packages/runtime-js/src/internal/event-loop-keepalive.ts, packages/runtime-js/src/builtins/timers.ts, packages/workbench/src/workers/kernel-worker-entry.ts]
---

## Context

`keepaliveState()` captures `hostSetTimeout = globalThis.setTimeout.bind(globalThis)` on its
first call; its comment requires the host timer. The first call comes after
`installTimerGlobals()` replaced `globalThis.setTimeout` with rifty's `Timeout` wrapper —
in the parity harness realm (observed) and in the order of `kernel-worker-entry.ts:43-44`
(`installTimerGlobals()` then `installEventLoopKeepalive()`, which does not touch the state;
not observed in Chromium). The drain tick then is a rifty `Timeout`: one keepalive ref (sampled
outside the tick: `activeRefs()` +1; the cap message's count, read inside the tick, excludes it)
and an entry in `handlesById` under a sequential numeric id.

Observed (Node v24.16.0 host, runtime-js source at `e4e5feaa9`, throwaway probes 2026-11-29):

- `installTimerGlobals()`, then a guest `setTimeout(() => { for (let i = 0; i < 10_000; i++) clearTimeout(i); }, 50)` and
  `awaitDrain({ capMs: 1_000 })` → neither resolved nor rejected within 5 s, `activeRefs()` 0: the
  sweep cleared the drain's own tick, so the cap check never runs again. State captured before
  `installTimerGlobals()` → `drained`.
- Id sweep itself: Node v24.16.0 `setTimeout(() => console.log('uncoerced fired'), 50); const t = setTimeout(…, 50); +t; for (i < 1e4) clearTimeout(i)`
  prints `uncoerced fired` (Node clears by number only a timer whose primitive was taken);
  rifty's timers print nothing — `handlesById.set` runs in every `Timeout` constructor.

No public surface lists handles (`process._getActiveHandles` / `getActiveResourcesInfo` absent),
so the extra ref is not otherwise guest-visible; exit timing unchanged (the tick unrefs before it
samples).

Owner: runtime-js (timers + keepalive). Trigger: next pickup in timers/keepalive. Needs a RED at
the product seam (child realm, guest id sweep → drain settles) and a parity row for the
uncoerced-timer sweep before any fix.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
