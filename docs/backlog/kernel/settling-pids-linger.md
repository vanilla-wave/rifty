---
area: kernel
status: draft
title: Why do `settlingPids` stay after their processes ended?
created: 2026-12-07
why: snapshots of a green run show one settled pid kept per finished command; whether anything user-visible follows is unknown
sources: [issue 565, local snapshot run 2026-12-07, tests/browser-unit/fixtures/hang-snapshot.ts]
code: [packages/kernel/src/process-manager.ts]
---

## Question

Local green run of `vite-build-failure-containment` with the #565 snapshot forced at 3 s
(2026-12-07, not committed): the process manager of the realm running the `vite` commands
(`realm-0`) holds one more settled pid per earlier command — `settlingPids [4]` during
build 0, `[4, 7]` during build 1, `[4, 7, 10]` during the fault build — while its table holds
only the running `vite`. `retire()` added them; `endSettlement()` never ran. The set only grows
with commands, and a pid in it refuses new children with that parent (`assertAdmitsChild`).
Which terminal callback does not finish for these pids, and is the growth or the fence ever
user-visible (pid reuse, a long-lived shell)?

Not related to the #565 hang shown (green run; the hang's cause was a thread trap).
