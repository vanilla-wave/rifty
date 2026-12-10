---
area: distribution
status: draft
title: The isolate guest's `structuredClone` of an object graph is ~250× Node's time — every object passes ~16 throwing brand checks
created: 2026-12-10
why: a program cloning a few MiB of plain objects (state snapshots, parsed JSON, a DOM's data) takes seconds where Node takes milliseconds; with the default `timeoutMs`/`memoryLimitMb` about 8 / 12 MiB of graph ends the run where Node finishes
sources: [docs/adr/distribution/0598-isolate-guest-structuredclone-is-a-js-port-of-v8-s-valueserializer-and-node-s-message-serialize.md, docs/backlog/distribution/reference/isolate-guest-structured-clone/cost.mjs, packages/isolate-host/README.md]
code: [packages/isolate-guest/src/guest/structured-clone/kinds.ts, packages/isolate-guest/src/guest/structured-clone/serialize.ts]
---

## Context

Measured 2026-12-10 (PR #762, ADR-0598 §Cost; linux-x64 WSL2, 20 threads, under the machine lock,
Node v24.16.0; `node docs/backlog/distribution/reference/isolate-guest-structured-clone/cost.mjs
--candidate native`, medians):

| clone | guest | Node |
|---|---|---|
| `ArrayBuffer` 1 / 16 MiB | 0.23 / 7.1 ms | 0.45 / 7.8 ms |
| object graph 1 / 16 MiB (`{id, name, ok, tags: [..], at: {x, y}}` items) | 3 628 / 54 281 ms | 14 / 247 ms |
| smallest `memoryLimitMb`, 16 MiB graph (building it alone: 56) | 320 | heap 110 MB |

Cause: V8 decides an object's kind by its instance type, whatever its prototype. JS can tell `Map`,
`Set`, `WeakMap`, `WeakSet`, `ArrayBuffer`, `SharedArrayBuffer`, `WeakRef`, `FinalizationRegistry`, the
`BigInt`/`Symbol` wrappers and the wasm objects only by calling a method that throws on anything else
(`kinds.ts` `tries`). An ordinary object fails all ~16. One throw costs 4–10 µs (Node v24.16.0,
`try { Map.prototype.has.call({}) } catch {}`, 10⁵ iterations). In a Node CPU profile of the probe's
candidate A (the same algorithm), the brand checks take about two thirds of the time. The record tree
holds the whole value before the copy is built, which is where the memory goes.

Levers, with their measured or estimated effect (no design):

- **`Error.stackTraceLimit = 0` while the brand checks run.** Measured on candidate A in Node: 1 MiB graph 6.4 → 2.6 s (≈2.5×).
  - Exact only if `Error.stackTraceLimit` is the guest's plain writable data property; an accessor would run guest code.
  - No guest code runs inside the window.
  - The gap stays ~100×.
- **Decide the kind without a throwing call when the prototype chain is untouched.** Estimated, not measured: well under the throw cost per object.
  - Example: an object whose only prototype is `Object.prototype` needs no throwing check.
  - Exact only when a replaced prototype can be ruled out. An exotic object reaches an ordinary-looking chain through:
    - `Object.setPrototypeOf` / `Reflect.setPrototypeOf` / the `__proto__` setter;
    - `Reflect.construct(Map, [], F)` with `F.prototype` of another chain.
  - Ruling these out means either watching those calls (replacing guest-visible intrinsics) or declaring that clone a difference.

Compat: `isolate-host.md` row `structuredClone` ⚠️ (Cost). Dedup 2026-12-10: backlog titles/`code:`,
traps, ADR §Declined concepts — no item on clone or brand-check speed
(`runtime-js/util-types-is-promise-brand` is about the brand's exactness, not its cost).

## Question

Which levers, if any, does the isolate guest take for graph clone speed, and at what declared
difference? The user's standing word on isolate cost (2026-12-10, via the manager): «пока нет,
оптимизируем отдельно».
