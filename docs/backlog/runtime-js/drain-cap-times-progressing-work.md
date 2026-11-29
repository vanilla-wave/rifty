---
area: runtime-js
status: draft
title: The 30 s drain cap times a child's whole async run from entry return, so a program still making progress past 30 s is force-killed
created: 2026-11-29
why: ADR-0152 §4 and the compat row describe the cap as a net for a loop that never drains; it also kills a CLI that is working (twelve slow children, a long download, a 40 s timer) — on a slow machine sooner.
sources: [docs/adr/runtime-js/0152-child-realm-event-loop-drain-loud-fail-exit-contract.md, docs/public/compat/process.md, docs/backlog/toolchain-build/parity-runner-drain-cap-reds-under-load.md]
code: [packages/runtime-js/src/internal/event-loop-keepalive.ts]
---

## Context

`awaitDrain` rejects when `now() - start > capMs`, `start` taken when the drain begins (the
kernel drain hook, after the entry's top level returns; default `DEFAULT_DRAIN_CAP_MS` 30 000);
progress does not move `start`. Compat row (`process.md`): "a refed loop that never drains is
force-killed"; ADR-0152 §4: "safety-net against genuine hangs/leaks".

Observed (throwaway probe, Node host, `e4e5feaa9`): a timer chain stepping every 300 ms for
1.8 s under `awaitDrain({ capMs: 1_000 })` → rejected at 1 001 ms, 3 of 6 steps done,
`(1 active ref(s))`. Same shape the parity runner had at its 10 s harness cap (12 sequential
forks judged as one drain; fixed in the harness by the drain-cap PR, not in the product).
Not observed: the 30 s product cap on a real browser program (no user-action repro run).

Open: whether the product cap should time idle-without-progress rather than total — a
decision for ADR-0152 §4 (what counts as progress), not assumed here.

Owner: runtime-js (keepalive). Trigger: a user program killed at the cap while working, or
the next ADR-0152 revision.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
