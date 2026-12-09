---
area: runtime-js
status: draft
title: "`.map`/`filter`/`slice` of a `node:vm` context array return a host array (Node: the context's)"
created: 2026-12-09
why: "`util.isDeepStrictEqual(vm.runInNewContext('[1, 2]').map((x) => x), [1, 2])` is `true` in rifty (QuickJS engine), `false` in Node — the result's realm differs silently"
sources: [PR-721, ADR-0593, docs/public/compat/modules.md]
code: [packages/runtime-js/src/builtins/vm/membrane.ts]
---

## Context

The membrane's ARRAY wrapper (`membrane.ts` `#wrapArray`) is a `Proxy` over a host array snapshot with a
`null` prototype; since PR #721 its `constructor` is the context's `Array` (parity
`vm/quickjs-array-constructor`; before it was the host's, and Node's deep equality, ADR-0593, found a
context array deep-equal to a host one). Array methods still run off the host target: `.map` is host
`Array.prototype.map`, whose `ArraySpeciesCreate` reads `constructor` → the wrapper of the guest `Array`
(a host-thunk `Proxy`, realm: host) → `@@species` `undefined` → a host array. In Node `map` and
`constructor` both come from the context, so the result is a context array. Probe 2026-12-09, `node -e`
vs parity runner (in-process rifty):

| call | Node | rifty |
|---|---|---|
| `util.isDeepStrictEqual(vm.runInNewContext('[1, 2]').map((x) => x), [1, 2])` | `false` | `true` |
| `vm.runInNewContext('[1]').map((x) => x) instanceof Array` | `false` | `true` |

Same code on the Workbench (by reading); the isolate guest's `vm` throws (engine not preloaded), not
reached.

## Question

Should a context array's methods run in the context's realm (a live wrapper instead of the host
snapshot), and at what cost? Kill condition: a program whose result depends on the realm of a context
array's `map`/`filter`/`slice` result, or a membrane change giving the array wrapper guest-realm methods.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
