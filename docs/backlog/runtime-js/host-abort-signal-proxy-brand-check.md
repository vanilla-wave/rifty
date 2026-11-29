---
area: runtime-js
status: draft
title: On browser hosts a Proxy over an AbortSignal fails when fs reads its aborted, where Node's works
created: 2026-11-29
why: since fs honours `signal` (PR #494) it reads `signal.aborted`; on browser hosts the signal is the host's native `AbortSignal`, whose getter rejects a Proxy receiver, so a program passing a Proxied signal to `fs.promises.writeFile`/`fs.readFile` fails there and worked on main (which never read it)
epic: node-streams-as-in-node
sources: [PR-494, docs/backlog/runtime-js/stream-core-abort-listeners-host-event-target.md, docs/backlog/runtime-js/host-abort-signal-default-reason-message.md]
code: [tools/node-parity-runner/cases/fs/host-signal-proxy-program.ts, tests/browser-unit/fixtures/node-file-pins.json, packages/runtime-js/src/builtins/fs-signal.ts]
---

## Context

Found by PR #494's CI (2026-11-29), confirmed by its review round 2: `fs.promises.writeFile(p, 'x', {
signal: new Proxy(new AbortController().signal, {}) })` and `fs.readFile(p, { signal: … }, cb)`.

| host | outcome |
|---|---|
| Node v24.16.0 (its JS `AbortSignal`) | `ok`, written / read |
| rifty in-process, isolate (Node's `AbortSignal`) | `ok` (rows `host-signal-proxy.test.ts`, `abort-event-target.test.ts`) |
| main's browser bundle | `ok` (`signal` never read) |
| no-COI SDK and COI Workbench, Chromium (the host's native `AbortSignal`) | `TypeError: Illegal invocation`: the promise form rejects with it; the callback form throws it at the call (the call's abort check, as Node's `checkAborted` with a throwing getter) (`node-file-parity` row `fs-signal-host-proxy`, rifty's output pinned, Node's asserted as `nodeStdout`) |

The getter is the browser's; rifty does not make host getters Proxy-safe. Owner: the browser hosts'
`AbortSignal` — next to `runtime-js/stream-core-abort-listeners-host-event-target` (AL), whose
variant D (Node's classes as globals there) would also close this; the same root as
`runtime-js/host-abort-signal-default-reason-message`. Compat: `fs.md` row «`signal` through a
`Proxy` (browser hosts)» ❌.

## Question

- (open) Closed with AL's variant choice, or a browser-host ceiling (compat ❌ stays)?

## Challenge

challenge: 2026-11-29 — none (finding capture; README §Challenge)
