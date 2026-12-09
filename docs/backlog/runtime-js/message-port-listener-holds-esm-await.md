---
area: runtime-js
status: draft
title: Can an ES module top-level await on a MessagePort message end 13 in rifty where Node waits for the message?
created: 2026-12-09
why: rifty's port listeners never ref a port (ADR-0447 gap); since ADR-0594 an ES module entry's import job no longer holds the loop, so an await on a message only a listener waits for may be pending work rifty does not count
sources: [docs/adr/runtime-js/0447-count-referenced-messageports-in-child-realm-keepalive.md, docs/adr/runtime-js/0594-an-import-job-holds-the-event-loop-only-through-its-host-work-a-drained-loop-ends-an-unsettled-es-module-entry-as-node.md]
code: [packages/runtime-js/src/internal/message-port-ref.ts]
---

## Context

Node refs a `MessagePort` while it has a `'message'` listener (`onmessage` included); rifty does not
(ADR-0447 "Listener referencing", declared there). Before ADR-0594 the whole import job of an ES
module entry held the loop, so `await new Promise((r) => { port.onmessage = r; })` at the top level
never met the gap.

Observed (2026-12-09): same-realm delivery is not affected — parity `worker_threads/message-channel`
(an `esm` case awaiting `port1.onmessage` after `port2.postMessage`) equal on the in-process runner;
browser-unit row `tla-message-channel` covers the browser hosts. Not reproduced: a message from
another realm that arrives after the drain's idle samples with no held handle on rifty's side
(a `worker_threads` Worker holds its own ref until it exits).

## Question

Is there a user-reachable path (a port transferred from a Worker that then exits, a port from the
host page) where the message arrives after rifty's drain is idle? If yes: a RED row against live Node
first; the carrier is open (ADR-0447 §Rejected declined listener referencing on recorded pairs).
