---
area: distribution
status: draft
title: Isolate guest arms each timer in its own host task, so host load between two arms can reorder timers a guest armed back to back
created: 2026-12-07
why: a user program on the isolate host that arms a longer timer, then a shorter one, in one synchronous block may see them fire in the reverse order because of another call's host work — an order Node changes only if its own process stalls between the two statements; unreproduced
sources: [https://github.com/rifty-labs/rifty/issues/623, https://github.com/rifty-labs/rifty/pull/626]
code: [packages/isolate-guest/src/guest/web-shim.ts, packages/isolate-guest/src/bridge.ts, packages/isolate-host/src/child/main.ts]
---

## Context

Found reviewing #626 (guest-timer triage of parity cases). Code, read 2026-12-07:

- Guest `setTimeout`/`setInterval` → `bridge.timerStart(id, delay, repeat)` per call
  (`isolate-guest/src/guest/web-shim.ts`, `startTimer`).
- `timerStart` arms a host `setTimeout(tick, delay)` at the moment the host runs it
  (`isolate-guest/src/bridge.ts`); expiry = host now at that call + delay.
- The guest runs on the isolate's thread (`start.apply`, async); each bridge function is an
  `ivm.Callback`, run as its own task on the worker's main thread (`isolate-host/src/child/main.ts`:
  "guest writes arrive as separate host tasks"). One worker runs several calls at once (README).

Node, checked (Node 24.16.0, linux x64): each `setTimeout` takes a fresh loop time, not one cached
per synchronous block —
`node -e "setTimeout(()=>console.log('20ms'),20); const t=Date.now(); while(Date.now()-t<30); setTimeout(()=>console.log('5ms'),5);"`
prints `20ms`, `5ms` (3 of 3). So both hosts order by the arm moment + delay; the gap between two
arms is the difference. On Node it is the guest's own work between the statements (plus a stall of
the process). On the isolate guest it also holds the worker main thread's wait for the second
`timerStart` task: any host work queued ahead of it (another call's writes, flushes, timers, GC).

## Question

Can host load on the isolate worker reorder two timers a guest arms back to back — longer first,
shorter second, nothing between — where Node, on the same program, does not? Probe that settles
it: guest `setTimeout(() => log('20'), 20); setTimeout(() => log('5'), 5);` in one block, the
worker's main thread held by a synchronous host task of ≥ 30 ms that runs between the two
`timerStart` calls — proved by host timestamps of both calls ≥ 30 ms apart, else the run proves
nothing; which real host work (if any) can sit there is part of the question. Compare the order
with real Node on the same program. Red = `20` first on isolate-host only → a product divergence
(and, if another call's work can be that task, a leak of one call's load into another's timer
order). Do not prescribe the fix before the probe.
