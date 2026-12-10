---
area: runtime-js
status: draft
title: "Deep equality of the browser hosts' own web classes (`Blob`, `CryptoKey`, …) is not Node's"
created: 2026-12-09
why: Node's verdict for a `Blob`/`File`/`AbortSignal`/`Event` comes from own symbol keys of Node's classes; a browser host's class has none, so two different `Blob`s compare equal there — silently
sources: [PR-t3/deep-equal-as-node, ADR-0593]
code: [packages/runtime-js/src/builtins/deep-equal/bindings.ts, tests/browser-unit/deep-equal.spec.ts]
---

## Context

Since ADR-0593 the comparison is Node v24.16.0's `internal/util/comparisons.js` on every host. For
an object it has no branch for, Node compares own enumerable keys; strict and partial modes add own
enumerable symbols. Node's `Blob` keeps `kHandle`/`kLength`/`kType` there (`Reflect.ownKeys(new Blob(['a']))`,
Node v24.16.0: `[Symbol(kHandle), Symbol(kLength), Symbol(kType)]`); `File`, `AbortSignal`, `Event`
answer `false` for different state the same way. The isolate guest's `Blob` is Node's class (equal
to Node, `packages/isolate-host/tests/deep-equal.test.ts`); on the Workbench/SDK the global is the
browser's, with no own keys. Measured 2026-12-09, Chromium 148 COI Workbench vs `node -e`:

| call | Node | Workbench |
|---|---|---|
| `util.isDeepStrictEqual(new Blob(['a']), new Blob(['bb']))` | `false` | `true` |
| `assert.deepStrictEqual(new Blob(['a'], { type: 'text/plain' }), new Blob(['a']))` | `ERR_ASSERTION` | passes |
| two `subtle.generateKey` HMAC keys, `util.isDeepStrictEqual(a, b)` | `false` | `NotImplementedError: util.isDeepStrictEqual.CryptoKey` |

Pinned in `tests/browser-unit/deep-equal.spec.ts` (each row must still differ). `CryptoKey`: a host
key's material is readable only through async `exportKey` (and not at all when non-extractable),
so the comparison throws rather than guess (ADR-0593 §Portability). Other host classes
(`File`, `AbortSignal`, `Event`, `Headers`, `Request`/`Response`, …) not measured on the Workbench.
Compat modules.md row "Deep equality: host web classes". Dedup 2026-12-09: no item on host classes
in deep equality; `isolate-guest-web-api` epic is the isolate's classes, not the browser's.

## Question

Node's web classes on the browser hosts (as the isolate's `Blob`), a per-class rule in the
comparison, or declared as is? Which classes reach a user's test (`Blob`/`File` from `fs.openAsBlob`,
`fetch` bodies)?

## Challenge

challenge: 2026-12-09 — not run (factual capture; no direction adopted)
