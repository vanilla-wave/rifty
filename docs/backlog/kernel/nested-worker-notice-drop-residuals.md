---
area: kernel
status: draft
title: A realm that ends itself right after terminating a nested Worker is retained by Chromium
created: 2026-10-25
why: ADR-0548 covers ancestor kills only; a guest kill or child exit followed by the realm's own exit still drops the child's termination notice and leaks the realm thread and every ancestor
user_story: As a dev whose Node script kills its child process and then exits, I want every Worker thread released, but today the script's realm and its parent stay alive until reload
sources: [docs/adr/kernel/0548-ending-realms-leave-nested-workers-to-the-context-destruction-cascade.md, docs/process/traps.md]
code: [packages/kernel/src/process-manager.ts, packages/kernel/src/spawn-worker.ts, packages/kernel/src/worker-entry.ts, packages/runtime-js/src/ipc/no-coi-child-process.ts, packages/workbench/src/support/support-worker.ts]
---

## Context

Mechanism and standalone repro: ADR-0548 §Context, trap
`nested-worker-notice-drop`. ADR-0548 releases nested Workers only in a realm
an ancestor kill is ending. A realm that ends on its own after an explicit
nested `terminate()` is not covered.

Observed on the ADR-0548 tree (macOS arm64, Chromium 148.0.7778.96, 2026-10-25),
temporary browser-unit probe: `top` spawns `mid` 20 times; `mid` spawns `leaf`,
then on `leaf` stdout calls `leaf.kill('SIGTERM')` and, in `leaf`'s `close`
handler, spins 50 ms and calls `process.exit(0)`. `node top.mjs` exits 0;
6 s later 21 extra Workers remain (20 `mid` + `top`), 2 of 2 runs. Same
script shape as `tests/browser-unit/nested-worker-retirement.spec.ts` with
`MID` replaced by the above.

Standalone (`reference/nested-worker-notice-drop-repro`, varied by hand):
parent `terminate()`s child, busy 5 ms, `close()` in the same task → 15/15
retained; a `setTimeout(0)` before `close()` → 0/15; terminate, yield, then
busy 200 ms while the page terminates the parent → 15/15. No script-visible
signal follows Chromium's `WorkerThreadTerminated`, so no yield or deadline
proves the notice ran.

Other shapes of the same drop, not measured:

- Workbench shutdown over a live run at the owner level: the owner terminates
  its run Workers while live, then self-closes; 0 of 15 rounds retained in
  `nested-worker-retirement.spec.ts` after ADR-0548.
- Direct kill of a nested intermediate process whose host survives: frames
  carry `cascade: false` before the host fences it; no product caller
  (`process.kill(pid)` and shell `kill -TERM` are loud gaps).
- `spawnKernelWorker` `rollbackFailedSpawn`, `no-coi-child-process.ts`
  cleanup `terminate()`, `support-worker.ts` child `terminate()` followed by
  `check-sandbox-support.ts` terminating the support Worker.
- no-COI forwards `cascade` (`no-coi-child-process.ts` `remoteControl.kill`)
  but its raw cleanup `terminate()` ignores the latch, so no carrier can
  discriminate the bit there yet.

Owner: kernel process lifecycle. Trigger: a zero-Worker poll or renderer
thread growth after a guest-initiated exit, or a Chromium release that changes
the drop. Next probe: commit the 21-Worker carrier above as RED, then decide
between an upstream Chromium report (publishing — user confirm) and a
topology that keeps Workers out of guest realms.

2026-12-07 (#614 review, prod playground `test:e2e:prod`, Chromium, fresh page per series, extra
kernel Workers counted 8 s after each command): the guest-kill and child-exit shapes above leak on
`main` (5dbf7d077). Dev browser-unit server (5 s after): `terminate(); exit()` 0 of 6, `spawn` →
`'close'` → `exit()` 5 of 10 (#614: 0 of 6, 4 of 10). Production: `w.terminate();
process.exit(4)` with a booted `worker_threads` Worker: 20 of 20 runs left a Worker (main and #614 alike;
an earlier 6-run series on main 3, then 4-run 2). `spawn('node', …)` → `'close'` → `process.exit(8)`: 9 of
20 on main, 11 of 20 with #614 (its exit path is main's there). Same shapes leave 0 on both: `exit()` beside a
live thread, in `'online'`, inside the thread, after `execSync`. Each leaked Worker keeps its realm and wasm
memory (`kernel/coi-page-wasm-out-of-memory-after-many-children`). #614 blocks `exit()` only in a realm that
never created a Worker, so it adds no such shape (`runtime-js/node-eval-work-queued-at-exit-runs`).

2026-12-09 (ADR-0548 Correction; was `kernel/vite-build-kernel-worker-outlives-exit`, #565): a Worker
ended in the process's own `'exit'` listeners was this drop's most frequent product trigger:
rolldown's WASI binding ≥ 1.3.4 `terminate()`s its threads there at every `vite build` exit, and
15 of 52 local Vite 8.4.1 builds (i5-13600KF, WSL2, load 0.4–8) kept the `vite` realm, unresponsive
to CDP; with that listener cut from the installed binding 0 of 12. Plain guest: two idle threads,
`terminate()` in `'exit'`, `exit()` → 20 of 20; threads parked in `Atomics.wait` (JS or wasm
`memory.atomic.wait32`) 0 of 54 — a busy Worker's termination completes ~2 s later, after its
parent's. Now covered: a Worker ended once the end began (`exit()`, natural, fatal) is released to
the realm's end (browser-unit `worker-end-at-process-exit.fault`, e2e-prod `worker-exit-shapes`
`exl.cjs`). Left: a Worker ended, or exiting by itself, shortly BEFORE the end begins (the shapes
above: `terminate(); exit()`, an async child's `'close'` then `exit()`); compat process.md row «A
nested Worker ended shortly before its process's end begins». Class kill: the topology option below
(also `runtime-js/worker-threads-prompt-start-atomics-wait`), the user's decision.

Dedup: no backlog item, goal map, trap or declined concept covered the drop
before ADR-0548; this records only what ADR-0548 leaves.
