---
area: runtime-js
status: draft
title: "An fs path that is neither a string, bytes nor a URL throws Node's ERR_INVALID_ARG_TYPE, and a URL-like object is read as a file URL"
created: 2026-11-24
why: rifty's hosts (the isolate guest too since ADR-0590) throw a code-less `TypeError('fs path must be string, Buffer, or URL')`; Node `TypeError [ERR_INVALID_ARG_TYPE]` naming the argument
sources: [PR-440]
code: [packages/runtime-js/src/builtins/fs-path.ts]
---

## Context

Found 2026-11-24 measuring PR #440 (the isolate guest's own symptom then, `Right-hand side of 'instanceof' is not an object`,
ended with ADR-0590: its `URL` is installed before the runtime).
`require('fs').readFileSync({})`: Node v24.16.0 → `TypeError` `ERR_INVALID_ARG_TYPE` `The "path"
argument must be of type string or an instance of Buffer or URL. Received an instance of Object`;
rifty's browser hosts (`fs-path.ts` `pathText`, code read) → `TypeError: fs path must be string, Buffer, or URL`, no `code`. Node's argument name
differs per call (`oldPath`/`newPath`, `src`/`dest`, `target`, `existingPath`), so `pathText` alone
does not know it. Not `path-arg-type-validation` (`node:path` only). Owner: runtime-js fs. Trigger:
a user request or a package branching on the code. Compat ⚠️ fs.md row "a path that is neither a
string, a `Buffer` nor a `URL`".

2026-12-07 (PR #658 review, round 3; live `node` v24.16.0 vs isolate-host `runCode`): a URL-like
object — a truthy `href`, a `protocol`, no `auth`/`path` (Node's `isURL`) — is a file URL to Node and a
path to read: `fs.readFileSync({ href: 'file:///tmp/a.txt', protocol: 'file:', hostname: '',
pathname: '/tmp/a.txt' }, 'utf8')` → Node the file's text; rifty `TypeError: fs path must be string,
Buffer, or URL` (`fs-path.ts` `pathText` takes only a `URL` instance).
