---
area: runtime-js
status: draft
title: "`url.fileURLToPath` rejects a wrong argument type with Node's `ERR_INVALID_ARG_TYPE`"
created: 2026-12-07
why: rifty throws the wrong code (`ERR_INVALID_URL_SCHEME`) where Node throws `ERR_INVALID_ARG_TYPE`; a program branching on `code` takes the other branch
sources: [PR-658-review-round-3]
code: [packages/runtime-js/src/internal/posix-file-url.ts, packages/runtime-js/src/builtins/url.ts]
---

## Context

Found by the PR #658 review (ADR-0590), round 3, outside its unit. Measured 2026-12-07, live `node`
v24.16.0 vs isolate-host `runCode` (head `f2f10c5d5`):

| call | Node | rifty |
|---|---|---|
| `url.fileURLToPath(5)` | `ERR_INVALID_ARG_TYPE` `The "path" argument must be of type string or an instance of URL. Received type number (5)` | `ERR_INVALID_URL_SCHEME` `The URL must be of scheme file` |
| `url.fileURLToPath({})` | `ERR_INVALID_ARG_TYPE` `… Received an instance of Object` | `ERR_INVALID_URL_SCHEME` |

Shared runtime code, every host. Owner: runtime-js `node:url`, with
`node-url-file-url-windows-option` (same two functions) and `file-url-host-error-platform`
(their host error text). Compat ⚠️ modules.md row "`url.fileURLToPath` argument
errors". Dedup: `node-error-code-label` owns the missing `[CODE]` header, not these codes; no other match.
`url.pathToFileURL` validates its argument since PR #733 (parity `url/path-to-file-url-arg-type`).
