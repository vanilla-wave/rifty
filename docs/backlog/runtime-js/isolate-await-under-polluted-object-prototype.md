---
area: runtime-js
status: draft
title: "An isolate guest that awaits while `Object.prototype.get` is polluted ends with a fatal TypeError (Node exits 0)"
created: 2026-11-29
why: a guest's own `Object.prototype` pollution (a library's or a test's) reaches rifty's guest-side code run in a promise job, which defines a property with an `Object.prototype`-inheriting descriptor; the program's output is Node's, but rifty adds a fatal error and exit 1
sources: [PR-482-review-round-1, packages/isolate-host/tests/fixtures/node-events-rows/object-prototype-polluted.cjs]
---

## Context

Found while writing PR #482's `object-prototype-polluted` row (review round 1, S2). It is not
`node:events`: the repro uses no module. Isolate `runCode` (`packages/isolate-host/dist`,
`guest.js` rebuilt at 76677a5b9) vs `node` v24.16.0:

```
Object.defineProperty(Object.prototype, 'get', { value: function () {}, writable: true, configurable: true });
(async () => { console.log('in'); await Promise.resolve(); console.log('after await');
  delete Object.prototype.get; console.log('done'); })();
node     → stdout "in\nafter await\ndone\n", exit 0
isolate  → same stdout; stderr "TypeError: Invalid property descriptor. Cannot both specify accessors
           and a value or writable attribute, #<Object>\n\nNode.js v24.0.0\n", exit 1
```

The same program without the `await` exits 0 on the isolate. So some rifty code that runs in a
promise job while the pollution holds calls `defineProperty` with a plain descriptor. Its site is
not located; the fatal report carries no frames. Not probed on the browser hosts or in-process.
The in-process parity host cannot show it either: its tsx transform gives every module esbuild's
`__name`, which has the same descriptor shape.

The unit E row works around it: its polluted window is synchronous.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
