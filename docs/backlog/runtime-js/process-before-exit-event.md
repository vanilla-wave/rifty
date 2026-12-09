---
area: runtime-js
status: draft
title: "`process` emits `'beforeExit'` when the event loop drains, as in Node"
created: 2026-09-24
why: Node emits `'beforeExit'` (with `process.exitCode || 0`) on natural drain and keeps running if a listener schedules work; rifty never emits it, so drain-time flushes and "keep alive until done" listeners never run
sources: [docs/backlog/runtime-js/reference/process-lifecycle-events-exit-code-evidence.md, docs/adr/runtime-js/0445-dispatch-node-process-lifecycle-events-before-terminal-handling.md, docs/public/compat/process.md]
code: [packages/runtime-js/src/builtins/process.ts, packages/runtime-js/src/internal/event-loop-keepalive.ts]
---

## Context

REV-12 discovery of `runtime-js/reference/process-lifecycle-events-exit-code-evidence.md`
(vitest-run-in-browser item 7; unit Out of scope, goal map §Out of scope
"note, not an obligation" — not on vitest's path: `grep -rn beforeExit`
over vitest 4.1.11 = 0, evidence). Node v24.16.0 evidence o07:
`a` / `BEFORE-EXIT 0` / `EXIT 0 undefined` / `EXIT2 0`, exit 0.

Probe 2026-09-24 (scratch `child-worker` parity case, forked child through
the kernel Worker route, `tools/node-parity-runner` `runInNode`/
`runInRifty` @ `8c8993649`): child
`process.on('beforeExit', c => out('beforeExit ' + c)); process.on('exit', c
=> out('exit ' + c)); out('body')`:

```
node v24.16.0: ["body","beforeExit 0","exit 0"] code 0
rifty:         ["body","exit 0"]                code 0
```

Compat ❌ `docs/public/compat/process.md` "`'beforeExit'` event".

Isolate host, 2026-11-29 (PR #482 review round 1, nit 13; isolate `runCode` at PR #482's head):
`process.on('beforeExit', c => console.log('beforeExit', c)); process.on('exit', c => console.log('exit', c))`
→ Node v24.16.0 `node -e`: `beforeExit 0` / `exit 0`; isolate: `exit 0` only. Same gap, `-e` path.

An ES module top-level await settled only by a `'beforeExit'` listener (2026-12-09, ADR-0594):
Node `be` / `after`, exit 0; rifty (every host) `Warning: Detected unsettled top-level await …` and 13 —
the drain judges the entry unsettled with no `'beforeExit'` turn first. Pinned isolate row
`esm-files-rows.ts` "a top-level await a 'beforeExit' listener settles"; emitting it belongs before
`endUnsettledEntry` in `NodeProcessExit.beginNatural` (a listener's new work resumes the drain).

## Next

Owner runtime-js (process lifecycle, ADR-0445 dispatch + ADR-0152 drain).
Trigger: a claimed program using `'beforeExit'` (flush-on-drain, work
scheduled from the listener). Parity first: o07, a listener that schedules
a timer (emitted again after it drains), none after explicit `exit()` or a
fatal error.
