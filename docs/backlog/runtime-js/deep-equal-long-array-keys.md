---
area: runtime-js
status: draft
title: "Deep equality does not see an extra own string key on an array or typed array longer than 4096 elements"
created: 2026-12-09
why: Node answers `false` for `Object.assign(Buffer.alloc(4097), { x: 1 })` vs `Buffer.alloc(4097)`; rifty answers `true` (silent) because listing a long array's named keys costs one string per index — 16 MiB `Buffer`s ended an isolate run by memory
sources: [PR-721, ADR-0593, docs/public/compat/modules.md, docs/backlog/runtime-js/reference/inspect-long-typed-array-extra-keys/evidence.md]
code: [packages/runtime-js/src/builtins/deep-equal/bindings.ts, packages/runtime-js/tests/fixtures/deep-equal/declared.cjs]
---

## Context

Node v24.16.0's `internal/util/comparisons.js` asks `internalBinding('util').getOwnNonIndexProperties`
(V8 `kSkipIndices`) for the named keys of an array or a view. rifty's binding (`bindings.ts`) lists them
with `Object.keys` up to `KEY_LIST_BOUND` = 4096 elements; above it only own symbols (exact, free at any
length). Every host (one binding). Pinned both sides: `tests/fixtures/deep-equal/declared.cjs` +
`declared.json` (in-process, isolate, Workbench). Node, `node -e`:

| call (N = 4097) | Node | rifty |
|---|---|---|
| `util.isDeepStrictEqual(Object.assign(new Uint8Array(N), { x: 1 }), new Uint8Array(N))` | `false` | `true` |
| same, `Buffer.alloc(N)`, `new Array(N).fill(0)` | `false` | `true` |
| `assert.deepStrictEqual` of the same | `ERR_ASSERTION` | passes |

Why a bound (cross-review of PR #721, 2026-12-09, isolate `runCode`/`exec` at 256 MiB, linux-x64):
enumerating at every length made a 1 MiB `Buffer` comparison 125–170 ms (main 3 ms), 16 and 64 MiB
`termination: 'memory'` (main 17–111 ms), a 4M-element array 2.2 s (main 47 ms), 8M `memory`,
the COI Workbench 64 MiB 9–19 s (main 54–61 ms). Cost of one listed element in the isolate: ~0.12 µs
(typed array), ~0.24 µs (array); the bound and its measurements: ADR-0593 §Consequences.

Routes tried, none exact and length-free (probe on `Uint8Array`; arrays by reading; engine facts and probe: `reference/inspect-long-typed-array-extra-keys/`,
the same gap in `util.inspect`, `inspect-long-typed-array-extra-keys`):

- `Object.keys`, `Object.getOwnPropertyNames`, `Reflect.ownKeys`, `Object.entries`/`values`,
  `JSON.stringify`, a `Proxy` over the value (its `ownKeys` forwards the same list): one entry per index;
- `for…in`: V8 collects every key up front (a `break` at the first key costs as the whole walk, probe);
- `Object.seal`: throws on a typed array with elements (probe), mutates an array; `isSealed`/`isFrozen` (by
  reading): answer of all keys, not the named ones; `structuredClone` drops named keys;
- `Object.values(v).length - v.length`: counts extras without names, still length-proportional and runs
  own getters Node does not run;
- isolate host: the guest's object cannot be passed by reference to the host's Node binding.

## Question

Kill condition: an engine call that lists own non-index keys (V8 `skip_indices` reachable from JS), or a
need from a user program to compare long values carrying named keys that justifies a length-proportional
route above the bound.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
