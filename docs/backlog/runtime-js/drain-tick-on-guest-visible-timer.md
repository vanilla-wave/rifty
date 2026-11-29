---
area: runtime-js
status: draft
title: The keepalive drain may poll through rifty's guest-visible ref-counted setTimeout instead of the host timer ADR-0152 §5 names, so a guest's numeric clearTimeout sweep can cancel it
created: 2026-11-29
why: Where the drain tick is a rifty `Timeout`, a program that clears timers by number stops the drain from ever settling or reaching its loud cap (observed on a Node host; the browser kernel child's order is inferred from code, not observed).
sources: [docs/adr/runtime-js/0152-child-realm-event-loop-drain-loud-fail-exit-contract.md, docs/backlog/runtime-js/timeout-state-not-node.md, docs/backlog/toolchain-build/parity-runner-drain-cap-reds-under-load.md]
code: [packages/runtime-js/src/internal/event-loop-keepalive.ts, packages/runtime-js/src/builtins/timers.ts, packages/workbench/src/workers/kernel-worker-entry.ts]
---

## Context

ADR-0152 §5: "rifty's own internal drain-poll timer uses a host-side `setTimeout` (uncounted)".
`keepaliveState()` captures `hostSetTimeout = globalThis.setTimeout.bind(globalThis)` on its first
call. When that call comes after `installTimerGlobals()`, the captured function is rifty's
`Timeout` wrapper:
- parity harness realm: observed (tagged ref-site log, 2026-11-29: the drain tick's `ref` via
  `timers.ts:78` ← `event-loop-keepalive.ts:381`). The harness keeps the product's lazy order on
  purpose: capturing the state before the case hides the declared row
  `tools/node-parity-runner/cases/fs/io-turn-replaced-bind.test.ts` (a guest-replaced `bind` read
  by the lazily made state). An in-realm case without stdin has no case deadline, so a guest id
  sweep would hang its drain there too;
- `kernel-worker-entry.ts:43-44` (`installTimerGlobals()` then `installEventLoopKeepalive()`,
  which does not touch the state): same order by code reading, not observed in Chromium.

Then each drain tick holds one keepalive ref (sampled outside the tick: `activeRefs()` +1; the cap
message's count, read inside the tick, excludes it) and sits in `handlesById` under a sequential
numeric id.

Observed (Node v24.16.0 host, runtime-js at `e4e5feaa9`, throwaway probe): `installTimerGlobals()`,
then a guest `setTimeout(() => { for (let i = 0; i < 10_000; i++) clearTimeout(i); }, 50)` and
`awaitDrain({ capMs: 1_000 })` → neither resolved nor rejected within 5 s, `activeRefs()` 0 (the
sweep cleared the drain's own tick, so the cap check never runs again). With the keepalive state
captured before `installTimerGlobals()` → `drained`.

Clearing an uncoerced timer by number is itself a known divergence (`runtime-js/timeout-state-not-node`,
row `timer-not-cleared-by-unrelated-number`, compat `process.md` `Timeout` state ⚠️). What is new
here is only that the drain's tick is such a timer. No public surface lists handles
(`process._getActiveHandles` / `getActiveResourcesInfo` absent), and exit timing is unchanged (the
tick unrefs before it samples).

Owner: runtime-js (keepalive). Trigger: next pickup in timers/keepalive, or `timeout-state-not-node`.
Not established: the browser kernel child's capture order (needs a Chromium probe).

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
