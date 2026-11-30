---
area: distribution
status: draft
title: Isolate host — a promise rejected inside an `'exit'` listener exits 0 with no diagnostic
created: 2026-11-19
why: Silent false success: Node exits 1 with the rejection's `[eval]` diagnostic; runCode exits 0, stderr empty.
epic: isolate-host-agent-tools
sources: [docs/public/compat/isolate-host.md, docs/backlog/runtime-js/process-exit-listener-effects.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-guest/src/guest/entry.ts]
---

## Context

Sandbox (ADR-0568): a member of the lifecycle class, compat ⚠️ (row "A run's lifecycle and exit status", measured in `reference/isolate-host-sandbox-lifecycle-class.md`). Owner and trigger: below (`epics/isolate-host-agent-tools`).

Found 2026-11-19 while checking `isolate-host-unhandled-rejection-lost-to-gc` (macOS arm64, Node v24.16.0,
isolated-vm 7.0.2 @ f405533a7):

`process.on('exit', () => { Promise.reject(new Error('r')) })` → `node -e` exit 1, stderr `[eval]` diagnostic
`Error: r`; `runCode` `{stdout: '', stderr: '', exitCode: 0}`. Same with stock isolated-vm and with one rebuilt
without `SetWeak()`, and with or without allocation after the rejection: not the GC loss. With the rebuilt addon,
the child logs that `onUnhandledRejection` fires, but delivering it to the guest fails `Isolate is disposed`:
the run's terminal was already reported. Cause beyond that unverified (where Node's natural exit still processes
rejections from `'exit'` listeners vs rifty's eval lifecycle ending at `exit()`). Neighbour, different surface:
`runtime-js/process-exit-listener-effects` (throw / `exitCode` in `'exit'`). Deterministic: exit 0 in 160/160 runs, 16 concurrent
under CPU load — the run's status is fixed before the report arrives; ceiling row `reject-in-exit-listener`
(`packages/isolate-host/tests/corpus.ts`, both lanes). Owner: `epics/isolate-host-agent-tools` (map item 1; the user agreed 2026-11-25 to fix it, F5). Trigger: now — independent of that goal's FIT; the manager may launch it on its own.

Closed by PR #486, its member below included (`async-wasm.test.ts`, strict rows).

Member, lost in 2199 of 2200 measured runs (PR #485, 2026-11-30): an error or rejection in the continuation of an async
WebAssembly compile, in the turn it settles — `WebAssembly.compile(bytes).then(() => { throw new Error('boom') })`
→ Node exit 1 + report, here exit 0, empty stderr, `main` the same for small modules.
Shapes, races and pins: `distribution/isolate-host-async-wasm-compile-run-ends-early`; its rows in
`packages/isolate-host/tests/async-wasm.test.ts` become Node's outcome when this lands.

## Challenge

challenge: 2026-11-19 — finding capture; no premise critic (README §Challenge)
