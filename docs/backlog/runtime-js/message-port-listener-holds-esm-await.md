---
area: runtime-js
status: draft
title: A program that made a MessageChannel or Worker keeps the pre-ADR-0594 hold on its suspended ES module evaluations, because rifty cannot count Node's MessagePort listener refs
created: 2026-12-09
why: Node refs a MessagePort while it has a 'message' listener; rifty cannot (ADR-0447 gap), so such a program's unsettled top-level await hangs or runs on to exit 0 as on main, where Node ends 13
sources: [docs/adr/runtime-js/0447-count-referenced-messageports-in-child-realm-keepalive.md, docs/adr/runtime-js/0594-an-import-job-holds-the-event-loop-only-through-its-host-work-a-drained-loop-ends-an-unsettled-es-module-entry-as-node.md]
code: [packages/runtime-js/src/internal/esm-evaluations.ts, packages/runtime-js/src/internal/message-port-ref.ts]
---

## Context

PR #735 review round 1 (2026-12-09) measured awaits that only a port listener holds in Node, with
the import job's hold removed (ADR-0594 §1). Node v24.16.0 printed and exited 0 (20 plain + 20 beside a
busy loop); `main` printed (the job's hold); the head before §6 ended 13 before the message came:

- same realm: `port1.onmessage` awaited, `port2.postMessage` from `AbortSignal.timeout(200)` (COI and
  no-COI);
- a port transferred to a `Worker`, then `worker.unref()` (COI);
- a port received from a `Worker`, then `worker.unref()` (COI).

ADR-0594 §6 keeps `main`'s outcome: once a program made a `MessageChannel` or a `Worker`, every
suspended ES module evaluation holds the loop. Rows `tla-message-channel-native-sender`,
`tla-worker-port-unref`, `tla-worker-received-port-unref` (`node-file-parity`, both browser hosts).

Left different from Node, as on `main`: in such a program an unsettled top-level await (or one on
unref'd work only) is held — a hang on COI (uncapped drain), the 600 s cap on no-COI — or runs on to
exit 0 over unref'd work; Node ends 13. Also `main`'s: `once(port, 'message')` /
`addEventListener('message')` never starts a web port (Node's NodeEventTarget does), so such an await
hangs on both trees (Node prints).

## Next

Count Node's listener ref per port (`'message'` listener added → ref + start, last removed /
`close()` / `unref()` → unref), then drop §6. Blocker found by ADR-0447 §Rejected: rifty's own ports
listened to after its install would hold the realm, and Chromium gives no close signal for a split
pair (a transferred peer that closes or whose Worker exits) — a hang where Node exits. RED first: the
three rows above with their programs' unsettled variants.
