---
area: runtime-js
status: draft
title: A no-COI `node` command that freezes a global ends as a failed command
created: 2026-11-29
why: the no-COI owner realm runs each `node` process in place and restores its globals afterwards; a guest that froze `globalThis` (SES-style lockdown) makes that restore fail, so the command reports `failed`, `exitCode: null`, where Node exits with the program's status
sources: [docs/adr/runtime-js/0581-one-realm-owner-of-error-preparestacktrace-node-s-default-hook-and-one-kisnodeerror-per-realm.md]
code: [packages/runtime-js/src/internal/node-process-globals.ts, packages/workbench/src/workers/no-coi-project-command.ts]
---

## Context

Found by PR #487's outside review, round 1 (S2). That PR changed only the
`Error` slots, so a changed slot that cannot go back retires the realm and
keeps the program's status (ADR-0581). The other restores of
`captureNodeProcessGlobals` keep the shape main has: the console `require`
mirror and the `-e` bindings (`require`, `module`, `exports`, `__filename`,
`__dirname`). Probe 2026-11-29 on main `41e7d5af3`'s function, Node v24.16.0,
the same steps the in-place `-e` run takes, then a guest freeze:

```
captureNodeProcessGlobals(true); define the five -e bindings; Object.freeze(globalThis); restore()
→ "require"
```

`no-coi-project-command.ts` then throws `ShellCommandLifecycleError('Node
process globals not restored')`: status `failed`, exit code `null`, Worker
replaced. Node: `node -e "Object.freeze(globalThis)"` exits 0. An unchanged
frozen `Error` stays frozen for the next in-place process (Node: each
process fresh); a frozen `process` or `console` were not probed. Not run on
the browser host.

## Question

Does the restore report the program's status and retire the realm for every
binding (as the `Error` slots do now), or keep the realm and leave the
frozen value? Settle against the no-COI carrier with a frozen `globalThis`,
`process` and `console`.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
