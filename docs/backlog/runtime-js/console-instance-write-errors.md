---
area: runtime-js
status: draft
title: A `new Console(stream)` does not swallow its stream's write errors as Node's does, so a log after the stream ended throws uncaught
created: 2026-12-07
why: Node's Console writes with a noop `'error'` listener and an error callback (`kWriteToConsole`, `ignoreErrors` true by default); rifty's `Console` instance calls `stream.write(text)` alone, so a write after `end()`/`destroy()` emits an `'error'` nobody listens to
sources: [docs/backlog/runtime-js/isolate-stdio-socket-members.md]
code: [packages/runtime-js/src/builtins/console.ts]
---

## Context

2026-12-07 (isolate guest stdout/stderr made core streams): the global console's writes to `process.stdout`/`stderr` take
Node's path (`writeToConsole` in `console.ts`, a core stream only, so browser hosts' rifty writers are unchanged):
`process.stdout.end(); console.log('x')` is silent as in Node. A `Console` instance the program builds
(`new console.Console(process.stdout)`, `new Console({ stdout: someWritable })`) still writes plainly: after its stream ended,
`ERR_STREAM_WRITE_AFTER_END` (or `EPIPE` on the isolate's ended stdout) is an uncaught `'error'` where Node prints nothing.
`ignoreErrors: false` is accepted and ignored (Node: plain `write`).

Not applied to instances in that PR: on browser hosts an instance over an io stream would change too (out of its scope).
Owner runtime-js (console). Fix: every instance writes through Node's `kWriteToConsole`, honouring `ignoreErrors`; RED: a
`new Console(stream)` log after `stream.end()`, live Node.
