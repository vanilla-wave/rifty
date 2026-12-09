---
area: runtime-js
status: draft
title: Parity cjs mode: a same-realm `node` child inherits the harness's cwd and env, so `parent-disconnect-close` is green without running its helper
created: 2026-12-09
why: a parity case that passes because its child failed to load proves nothing; here it hides a hang Node does not have
sources: [tools/node-parity-runner/cases/child_process/parent-disconnect-close.case.ts, docs/backlog/runtime-js/ipc-disconnect-listener-keepalive.md]
code: [packages/runtime-js/src/builtins/child_process-worker.ts]
---

## Context

Found 2026-12-09 on branch `t3/child-process-commands` (main `6a93cbc97`), parity runner cjs mode (the
same-realm route). `activeChildProcessContext()` reads the active bootstrap, else the realm's
`globalThis.process` — in the harness the HOST Node process — so a same-realm child spawned without `cwd`
starts in the host cwd (`/home/…/worktree`) with the host env, while the guest's `process.cwd()`
(`publicNodeProcess()`) is the case's cwd.

Case `child_process/parent-disconnect-close` (`fork('helper.cjs', [], {silent: true})`, helper
`process.on('message', () => {})`, parent `child.disconnect()`): the helper is not found from the host cwd
and exits at once, so the case is green. Given the guest's cwd the helper loads and the run fails:
`child realm exceeded keepalive drain cap (1000ms) — suspected hang or leaked handle (3 active ref(s))`
(2 of 2 runs) — the same-realm hold of `runtime-js/ipc-disconnect-listener-keepalive`.

The PR gives host programs (`sh`, `ps`, `kill`, files) the guest's cwd (`activeGuestCwd`); `node`
children keep the old source until this is decided. Fault: `provenance-lie`. RED reproduces once a
same-realm `node` child gets the guest's cwd.
