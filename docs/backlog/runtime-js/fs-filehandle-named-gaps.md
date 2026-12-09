---
area: runtime-js
status: draft
title: FileHandle, fs.promises and fs members still refused by name
created: 2026-12-09
why: `fs.promises.open` and `FileHandle` landed (branch `t3/fs-fd-filehandle`); four members stay `NotImplementedError` with compat ❌
sources: [docs/public/compat/fs.md]
code: [packages/runtime-js/src/builtins/fs-filehandle.ts, packages/runtime-js/src/builtins/fs-members.ts]
---

## Context

Named refusals left by the FileHandle unit, each a compat ❌ row:

- `FileHandle.prototype.readableWebStream` — a web `ReadableStream` (ceilings in the isolate, ADR-0557);
- `FileHandle.prototype.getAsyncId` — no async_hooks resource ids in rifty;
- `fs.promises.watch` — Node iterates its own FSEvent handle; rifty's `fs.watch` has no such engine;
- `fs.Utf8Stream` — Node 24's experimental SonicBoom port, not ported.

Browser hosts' `FileHandle.createReadStream`/`createWriteStream`/`readLines` throw
`NotImplementedError('fs.createReadStream.fd')` until the fd-reading Node streams land there
(`runtime-js/fs-read-stream-node-source`, `runtime-js/fs-write-stream-node-source`); the isolate has them.

## Question

Which of the four has a caller (a package or program) — none was seen in the pnpm/npm probes.
