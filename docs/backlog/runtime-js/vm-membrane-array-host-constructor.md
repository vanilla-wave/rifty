---
area: runtime-js
status: draft
title: "A `node:vm` context array's `constructor` is the host's `Array`: deep equality and `.map` treat it as a host array"
created: 2026-12-09
why: "`util.isDeepStrictEqual(vm.runInNewContext('[1]'), [1])` is `true` in rifty (QuickJS engine), `false` in Node — a test that must fail passes; since ADR-0593 the comparison reads `constructor` as Node does (main compared prototypes: `false`)"
sources: [PR-721, ADR-0593, docs/public/compat/modules.md]
code: [packages/runtime-js/src/builtins/vm/membrane.ts, tests/browser-unit/deep-equal.spec.ts]
---

## Context

The membrane's ARRAY wrapper (`membrane.ts` `#wrapArray`) is `Proxy(hostArray, { getPrototypeOf: () => null })`:
`instanceof Array` and the prototype are cross-realm as Node, but a `constructor` read reaches the host
array target, so it is the host's `Array`. Node v24.16.0's comparison (strict mode) checks `constructor`
first for a well-known constructor. Probe 2026-12-09, `node -e` vs parity runner (in-process rifty) and
the COI Workbench (Chromium 148):

| call | Node | rifty in-process | Workbench | rifty main |
|---|---|---|---|---|
| `vm.runInNewContext('[1]').constructor === Array` | `false` | `true` | `true` | `true` |
| `util.isDeepStrictEqual(vm.runInNewContext('[1]'), [1])` | `false` | `true` | `true` | `false` |
| `util.isDeepStrictEqual(vm.runInNewContext('[1, 2]').map((x) => x), [1, 2])` | `false` | `true` | — | `true` (by reading) |

Pinned on the Workbench: `tests/browser-unit/deep-equal.spec.ts` (each row still unlike Node). Two arrays
of one context compare `true` everywhere (as Node). The isolate guest: `vm` throws (engine not
preloaded), not reached. Why not a `constructor` trap: `.map`/`filter` on the wrapper run the host
`Array.prototype` method, whose `ArraySpeciesCreate` reads `constructor` — a guest function there makes
the species step reach the guest (`Symbol.species` crosses the membrane: loud T10) instead of Node's
realm rule (the context's array).

## Question

Should a context array be a context array to the host (its `constructor`, its methods and species in the
context's realm), and at what cost to the snapshot wrapper?

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
