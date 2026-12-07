---
area: toolchain-build
status: draft
title: Packed proofs' union closure keeps the last dir for a shared name@version
created: 2026-12-07
why: With `--with-budgets` the same name@version installed in another dir (e.g. a patched copy) would reach the surface proof packed from the journey's dir, unasserted.
sources: [PR #645 cross-review round 2]
code: [tests/integration/workbench-packed-consumer.mjs]
---

## Context

`main()` merges both proofs' closures with `new Map(plans.flatMap((plan) => plan[key]))`: for one
key (external: `name@version`; first-party: name) the journey's entry wins, and its dir is packed for both proofs. Probe 2026-12-07 on
PR #645's head: 73 shared identities, 0 with differing dirs — not observed, nothing asserts it.

## Question

Assert one dir per identity at the union (loud throw), or key the union by dir?
