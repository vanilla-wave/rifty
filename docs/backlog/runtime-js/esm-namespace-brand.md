---
area: runtime-js
status: draft
title: ES module namespace objects carry no brand — `util.types.isModuleNamespaceObject` is missing and the isolate guest clones a namespace
created: 2026-12-10
why: Node v24.16.0 tells a module namespace by V8's instance type; rifty's namespaces are ordinary objects, so its two readers of that brand answer differently from Node — one by a missing function (no loud throw), one by a silent clone
sources: [packages/isolate-host/tests/structured-clone-pins.json, docs/backlog/runtime-js/esm-loader-node-divergences.md, docs/adr/distribution/0598-isolate-guest-structuredclone-is-a-js-port-of-v8-s-valueserializer-and-node-s-message-serialize.md]
code: [packages/runtime-js/src/builtins/util-types.ts, packages/runtime-js/src/module-loader/esm-job-state.ts, packages/runtime-js/src/module-loader/interop.ts]
---

## Context

Found 2026-12-10 by PR `t3/isolate-structured-clone` (unit `distribution/isolate-guest-structured-clone`).
rifty's namespaces are null-prototype ordinary objects with getters and `@@toStringTag` `'Module'`
(`esm-job-state.ts`, `interop.ts`): a `toStringTag` check is spoofable. The only record is partial:
`interop.ts`'s `primedCjsNamespaces` WeakMap (primed CJS/builtin namespaces). `require(esm)` of a
module with a default export returns a separate facade (`esm-job-state.ts`), where Node returns the
namespace (`isModuleNamespaceObject(require('./d.mjs'))` → `true`) — the same root as
`esm-loader-node-divergences` (`require(esm)` returns a plain object). Two consumers of the missing
brand:

| call | Node v24.16.0 | rifty |
|---|---|---|
| `require('node:util').types.isModuleNamespaceObject(await import('data:text/javascript,export const a=1'))` (`node -e`) | `true` | every host: `TypeError: … isModuleNamespaceObject is not a function` (the member is absent, no `NotImplementedError`) |
| isolate guest, a file `ns.mjs` = `export const a = 1;`: `structuredClone(require('./ns.mjs'))` | `DataCloneError: [object Module] could not be cloned.` | a plain `{ a: 1 }` (matrix row `scenario/esm-namespace`, pinned, ADR-0598) |

Not this item: key order and descriptors of builtin namespaces (`builtin-esm-namespace-key-order`).
Unverified third reader: `util.inspect` (Node prints `[Module: null prototype] { … }`).

## Question

Can rifty brand a namespace exactly (no spoofable read), and where — options: the loader records
every namespace it creates (extending `primedCjsNamespaces`), or the namespace becomes an object
JS can tell apart otherwise; does the `require(esm)` facade get the brand (Node: it is the
namespace)? Until then, does the absent `isModuleNamespaceObject` stay absent or become a loud
`NotImplementedError`?
