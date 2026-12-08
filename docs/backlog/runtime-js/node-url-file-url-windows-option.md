---
area: runtime-js
status: draft
title: "`url.fileURLToPath`/`url.pathToFileURL` honour `{ windows: true }` as Node does"
created: 2026-12-07
why: rifty ignores the option and answers as POSIX, silently — a Windows path or a UNC URL built or read on a Linux service comes out wrong
sources: [PR-658-review-round-3]
code: [packages/runtime-js/src/internal/posix-file-url.ts, packages/runtime-js/src/builtins/url.ts]
---

## Context

Found by the PR #658 review (ADR-0590), round 3, outside its unit. Measured 2026-12-07, live `node`
v24.16.0 vs isolate-host `runCode` (head `f2f10c5d5`):

| call | Node | rifty |
|---|---|---|
| `url.fileURLToPath(new URL('file:///C:/x'), { windows: true })` | `'C:\\x'` | `'/C:/x'` |
| `url.pathToFileURL('C:\\x y', { windows: true }).href` | `'file:///C:/x%20y'` | `'file:///workspace/C:%5Cx%20y'` |
| `url.fileURLToPath('file://server/share/x', { windows: true })` | `'\\\\server\\share\\x'` | `ERR_INVALID_FILE_URL_HOST` (`… on a POSIX platform`) |

Node v24 takes `options.windows` on both (default `isWindows`). rifty's helpers are POSIX-only
(`posix-file-url.ts`) and read no options. Shared runtime code, every host. Owner: runtime-js
`node:url`. Trigger: a package converting Windows paths on a POSIX host. Compat ❌ modules.md row
"`url.fileURLToPath`/`pathToFileURL` with `{ windows: true }`". Dedup: no match.

## Question

Node's `fileURLToPath`/`pathToFileURL` (`lib/internal/url.js`, already generated for the isolate
guest, ADR-0590) for every host, or a Windows branch added to `posix-file-url.ts`?
