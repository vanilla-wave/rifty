---
area: kernel
status: draft
title: SIGKILL escalation retains the accepted outcome and requires a started cut
created: 2026-08-20
why: Escalation after SIGTERM still reports SIGTERM and cannot interrupt the preceding remote-descendant barrier
sources: [PR #270 inline review 2026-08-20, ADR-0347, packages/kernel/tests/worker-terminal-drain.fault.test.ts]
code: [packages/kernel/src/process-manager.ts]
---

## Context

PR #270 stopped the Worker on first SIGKILL but never reached that branch after accepting
another end. Injecting a stranded active write reproduced an unkillable SIGTERM cut.

2026-12-12 (#763, ADR-0340 correction). The physical stop now reaches a started cut via the
handle, local PID, remote or forwarded route. The committed prefix drains, including on first
SIGKILL. Guest `process.kill` and the emulated kill command do not expose this signal.
Node v24.16.0, child acknowledges SIGTERM then stays alive, parent sends SIGKILL, subscribed
pipes: close null/SIGKILL in 20/20. Open here: rifty retains the first accepted status
(SIGTERM), and escalation before the cut starts still waits for the existing remote-descendant
barrier. Changing the winning outcome needs an ADR-0347 decision.
