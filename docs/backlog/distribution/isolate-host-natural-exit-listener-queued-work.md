---
area: distribution
status: draft
title: Isolate host — the report of a throw an 'exit' listener queues has no `[eval]:1` header
created: 2026-11-22
why: At a natural exit Node reports a throw in a microtask an 'exit' listener queued with the `[eval]:1` header, its source line and caret; the isolate host prints the error and its frames alone (the status is Node's since PR #486).
sources: [docs/public/compat/isolate-host.md]
code: [packages/isolate-guest/src/guest/entry.ts]
---

## Context

`node -e "process.on('exit',()=>{queueMicrotask(()=>{throw new Error('L')})})"` (Node v24.16.0, linux-x64, re-run 2026-12-01):

- Node: exit 1, stderr `[eval]:1`, the source line, the caret, `Error: L`, `    at [eval]:1:50`, the trailer.
- `runCode`: exit 1, stderr `Error: L`, `    at [eval]:1:50`, the trailer.

The same after a throw by an `'exit'` listener itself is `runtime-js/process-exit-listener-effects`. The rest of this
item — every `.then` hop and `await` an `'exit'` listener queues, its `exitCode` / `exit()` / rejection, the fatal's
status, a `nextTick` that queues nothing — is Node's since PR #486 (corpus `exit-listener-*-natural`, exit differential
`exitThrow:*`). Browser hosts: `distribution/no-coi-exit-microtask-dropped`, `runtime-js/kernel-child-exit-listener-queued-output-lost`,
`runtime-js/kernel-child-exit-writes-data-loss`.

Owner: distribution (isolate host). Trigger: a consumer reading the header of a fatal at exit, or the next change to the
fatal report. Fix direction: the eval projection on the natural phase's fatal (`entry.ts` `setUncaughtHandler`).

## Challenge

challenge: 2026-11-22 — finding capture; no premise critic (README §Challenge)
