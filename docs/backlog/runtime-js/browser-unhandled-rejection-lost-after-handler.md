---
area: runtime-js
status: draft
title: "On a browser host a rejection made in a `nextTick` queued by an `unhandledRejection` handler is never reported"
created: 2026-11-29
why: Node reports every unhandled rejection to `unhandledRejection`; on the no-COI SDK (and COI Workbench, Node's own test-event-capture-rejections.js) the second one is lost and the run exits 0
sources: [packages/isolate-host/tests/node-events-suite.ts]
code: [packages/runtime-js/src/builtins/process-lifecycle-events.ts]
---

## Context

Found by unit E's carrier (Node's own `test-event-capture-rejections.js`, step
`avoidLoopOnRejection`), 2026-11-29; reproduced without `node:events`:

```js
function step1() {
  process.removeAllListeners('unhandledRejection');
  process.once('unhandledRejection', (err) => {
    console.log('step1 got', err.message);
    process.on('unhandledRejection', (err) => { throw err; });
    process.nextTick(step2);
  });
  (async () => { throw new Error('k1'); })();
}
function step2() {
  process.removeAllListeners('unhandledRejection');
  process.once('unhandledRejection', (err) => { console.log('step2 got', err.message); });
  const p = (async () => { throw new Error('j1'); })();
  p.then(undefined, () => process.nextTick(() => { (async () => { throw new Error('k2'); })(); }));
}
step1();
process.on('exit', () => console.log('exit'));
```

Node v24.16.0: `step1 got k1`, `step2 got k2`, `exit`. No-COI SDK (`project.run('node a.cjs')`,
Chromium 148, branch `t3/events-node-source`): `step1 got k1`, `exit`, exit 0 — `k2` never reaches a
listener and is not fatal either. Without step 1's churn the same step 2 is reported (checked).
Neighbours: `runtime-js/late-unhandled-rejection-drain` (a queued callback beats Chromium's
later-task `unhandledrejection`).

## Next

Owner runtime-js. Parity/browser-unit case from the program above first.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
