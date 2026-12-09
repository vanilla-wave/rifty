---
area: runtime-js
status: draft
title: "`util.types.isPromise` answers by the `[[Class]]` brand: a non-promise tagged `Promise` compares as a promise"
created: 2026-12-09
why: Node's `isPromise` is V8's internal check; rifty's reads `Object.prototype.toString`, so a forged tag, `Object.create(Promise.prototype)` or a `Proxy` of a promise is a promise to rifty — silently, in `util.types` and in deep equality (compared by identity)
sources: [PR-t3/deep-equal-as-node, ADR-0593]
code: [packages/runtime-js/src/builtins/util-types.ts, packages/runtime-js/tests/fixtures/deep-equal/declared.cjs]
---

## Context

Since ADR-0593 deep equality is Node's file; for an object it ends with `isPromise(val1) → false`
(identity), where `isPromise` is rifty's `util-types.ts`: `[[Class]]` brand. Node v24.16.0 vs rifty
(cross-review of PR #721, 2026-12-09, vitest in-process; every host by reading, one module):

| call | Node | rifty |
|---|---|---|
| `util.isDeepStrictEqual({ [Symbol.toStringTag]: 'Promise' }, { [Symbol.toStringTag]: 'Promise' })` | `true` | `false` |
| same, two `Object.create(Promise.prototype)` | `true` | `false` |
| same, two `new Proxy(p, {})` of one promise | `true` | `false` |
| `util.types.isPromise({ [Symbol.toStringTag]: 'Promise' })` | `false` | `true` |

Pinned both sides: `tests/fixtures/deep-equal/declared.cjs` + `declared.json`. On main before ADR-0593
deep equality answered as Node for these (it compared keys) and wrongly for two distinct real promises.

No exact check without an observable effect found in JS:

- `Promise.prototype.then` is the only call that throws on a non-promise first, but on a real one it adds a
  reaction and sets `[[PromiseIsHandled]]` (moves `unhandledRejection`/`rejectionhandled`) and may construct
  a species;
- `Promise.resolve(v) === v` (with `v.constructor` the realm's `Promise`): on a non-promise it reads `then`
  (a trap or getter runs) and, when callable, a job calls it later — user code;
- `Promise.resolve.call(C, v)` with a private `C`: both branches reach `C`; they differ only by a `constructor`
  read on `v`, invisible to the caller;
- `Object.prototype.toString` (today): forgeable by `Symbol.toStringTag`, prototype or a `Proxy`.

## Question

Kill condition: a side-effect-free promise brand check reachable from JS (an engine or host API), or a
program whose verdict depends on a forged promise tag.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
