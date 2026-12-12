---
area: distribution
status: draft
title: The isolate guest's `structuredClone` of an object graph is ~250× Node's time — every object passes 25 throwing brand checks
created: 2026-12-10
why: a program cloning a few MiB of plain objects (state snapshots, parsed JSON, a DOM's data) takes seconds where Node takes milliseconds; under the default `timeoutMs`/`memoryLimitMb` (30 000 / 256, measured 2026-12-11 linux-x64 load 6.7–15.6) 10–12 MiB of graph ends as `timeout` and with `timeoutMs` raised 14 MiB ends as `memory` where Node finishes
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

Cause: V8 decides an object's kind by its instance type, whatever its prototype. `kindOf` (`kinds.ts`)
tells `ArrayBuffer`, `SharedArrayBuffer`, `DataView`, `Date`, `RegExp`, `Map`, `Set`, the five wrappers
(`Number`, `String`, `Boolean`, `BigInt`, `Symbol`), `WeakMap`, `WeakSet`, `WeakRef`,
`FinalizationRegistry`, `DisposableStack`, `AsyncDisposableStack`, and seven wasm checks (`Module`,
`Memory`, `Table`, `Global`, `Instance`, `Exception`, `Tag`) each by a call that throws on anything
else (`tries`); an ordinary object fails all 25. Non-throwing checks (`Array.isArray`, the `%TypedArray%` tag getter,
`Error.isError`, arguments, the realm) stay. One throw: 8–11 µs, 4–6.5 with `Error.stackTraceLimit` 0
(2026-12-10, Node v24.16.0, `try { Map.prototype.has.call({}) } catch {}` / `Date.prototype.getTime`,
10⁵ iterations, machine at load ~2). A Node `--cpu-prof` of the probe's candidate A (the same
algorithm; `__probeSC` from `reference/isolate-guest-structured-clone/candidates/v8-port.cjs` over
the 1 MiB graph of `cost.mjs`, three clones) puts ~60 % of the time in `tries`. The record tree
holds the whole value before the copy is built, which is where the memory goes.

Levers, with their measured or estimated effect (no design):

- **`Error.stackTraceLimit = 0` while the brand checks run.** Measured on candidate A in Node (same program as the
  profile, 2026-12-10): 1 MiB graph 6.4 → 2.6 s (≈2.5×).
  - Exact only if `Error.stackTraceLimit` is the guest's plain writable data property; an accessor would run guest code.
  - No guest code runs inside the window, and the limit is restored before any guest-visible error (`DataCloneError`) is made.
  - The gap stays ~100× (estimated: 3 628 ms / 2.5 against Node's 14).
- **Decide the kind without a throwing call when the prototype chain is untouched.** Estimated, not measured: well under the throw cost per object.
  - Example: an object whose only prototype is `Object.prototype` needs no throwing check.
  - Exact only when a replaced prototype can be ruled out. An exotic object reaches an ordinary-looking chain through:
    - `Object.setPrototypeOf` / `Reflect.setPrototypeOf` / the `__proto__` setter, on the object or on any prototype in its chain
      (`Object.setPrototypeOf(Sub.prototype, Object.prototype)` for `class Sub extends Map`);
    - a newTarget whose `prototype` is another chain: `Reflect.construct(Map, [], F)`, or `new` on a Proxy of a
      `Map` subclass whose `get` trap answers `prototype`.
  - Ruling these out means either watching those calls in every guest realm (vm contexts too; replacing guest-visible
    intrinsics) or declaring that clone a difference.
- **`Object.prototype.toString`'s builtin tag** tells `Date`, `RegExp` and the `Number`/`String`/`Boolean` wrappers
  without a throw when no `Symbol.toStringTag` is in the chain (read by descriptor on a Proxy-free chain): 5 of the 25,
  exact. Estimated, not measured: about a fifth of the throws.

Compat: `isolate-host.md` row `structuredClone` ⚠️ (Cost). Dedup 2026-12-10: backlog titles/`code:`,
traps, ADR §Declined concepts — no item on clone or brand-check speed
(`runtime-js/util-types-is-promise-brand` is about the brand's exactness, not its cost).

## Question

Which levers, if any, does the isolate guest take for graph clone speed, and at what declared
difference? The user's standing word on isolate cost (2026-12-10, via the manager): «пока нет,
оптимизируем отдельно».
