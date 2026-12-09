---
area: toolchain-build
status: draft
title: "Parity runner `child-worker` programs: a `MessagePort.ref()` holds the host Node loop, not rifty's keepalive count"
created: 2026-12-09
why: on the parity runner's Node host `MessagePort.prototype.ref` is Node's own, so ADR-0447's counted port ref is never installed; a guest whose only pending work is a ref'd port (emnapi's `NodejsWaitingRequestCounter`, rolldown's detached build) exits there while Node and the product (COI) keep it alive — a harness exit read as a product exit
sources: [docs/adr/runtime-js/0447-count-referenced-messageports-in-child-realm-keepalive.md, tests/browser-unit/message-port-ref-keepalive.spec.ts]
code: [packages/runtime-js/src/internal/message-port-ref.ts, tools/node-parity-runner/src/run-in-rifty.ts]
---

## Context

Found while settling «`vite build` exits early» (PR esm-tla-cycle-and-exit, point 2): the early
exit reproduced only in this harness. `installMessagePortReference` returns when
`'ref' in MessagePort.prototype` (`message-port-ref.ts:206`) — true on a Node host, so a guest's
`port.ref()` is Node's native ref: it holds the host thread's loop, rifty's drain never sees it.

Record (Node v24.16.0, 2026-12-09, `kind: 'child-worker'`, temporary case; parent spawns
`node probe.cjs` with piped stdout and prints it plus `EXIT <code>`):

```js
// probe.cjs
const cell = new Int32Array(new SharedArrayBuffer(4));
const pendingWork = (ms) => Atomics.waitAsync(cell, 0, 0, ms).value;
const port = new MessageChannel().port1;
console.log('PORT|native-ref=' + Object.prototype.hasOwnProperty.call(MessagePort.prototype, 'ref'));
port.ref();
console.log('PORT|start');
pendingWork(300).then(() => { console.log('PORT|done'); port.unref(); });
```

Node: `PORT|native-ref=true`, `PORT|start`, `PORT|done`, `EXIT 0`. rifty (harness):
`PORT|native-ref=true`, `PORT|start`, `EXIT 0` — no `PORT|done`. Product COI route (no native
`ref`, counted ref installed) holds as Node: browser-unit `message-port-ref-keepalive.spec.ts`
(`emnapi-waiting-request-counter`, detached rolldown build on the vite8 template). No product
change (manager, 2026-12-09). A `zlib.gzip` as the only pending work also exits early in this
harness (`GZ|done 25` missing); that one is owned by `runtime-js/zlib-gzip-stream-lost-output-at-exit`.

## Next

Owner toolchain-build (parity runner). Trigger: the next program-parity case whose pending work
is a ref'd `MessagePort`. First step: decide whether the child-worker realm counts native port
refs (wrap Node's `ref`/`unref` into rifty's count, ADR-0447 shape) or the runner refuses such
cases loudly; a runner self-test row with the probe above, red today.
