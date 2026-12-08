---
area: kernel
status: draft
title: After `vite build` on rolldown's WASI binding 1.3.4, a kernel worker can outlive the build
created: 2026-12-08
why: Node ends every thread at process exit; in rifty, after a Vite 8.4.1 build exits, one `quickjs-kernel-worker-host` worker stayed alive (20–60 s, JS thread unresponsive) in 3 of 15 local probe runs, 0 of 5 on binding 1.0.3 — it blocks moving #565's containment row to 8.4.1
user_story: As a developer building a Vite 8.4.1 project in the Workbench, I want every thread of `vite build` gone when it exits, but today a kernel worker can stay alive in my page
epic: ci-throughput-5x
blocked_by: []
sources: [issue 565, PR #671 (2026-12-08 local probes), docs/backlog/kernel/sigkill-escalation-after-accepted-outcome.md, docs/backlog/runtime-js/worker-threads-prompt-start-atomics-wait.md]
code: [tests/browser-unit/vite-build-failure-containment.fault.spec.ts, tests/registry-locks/bu-vite-8.4.1/package-lock.json, packages/kernel/src/process-manager.ts, packages/runtime-js/src/builtins/worker_threads.ts]
---

## Context

Found while moving `vite-build-failure-containment.fault` (#565) to `bu-vite-8.4.1` (Vite 8.4.1,
`@rolldown/binding-wasm32-wasi` 1.3.4, which bundles its WASI runtime and parks through pthreads).
Local runs: i5-13600KF ×20, WSL2, Chromium headless, one Playwright worker, branch
`t3/lightningcss-requested-range` at d092f41c6.

- The spec on 8.4.1, ×5 (load average ~25, other threads' work): 3 red at `expectWorkerQuiescence`
  after a normal build: 1 extra `quickjs-kernel-worker-host.ts` worker after the 5 s poll. At 964e46ebf
  ten minutes earlier (lower load): 5/5 green.
- Probe: a copy of the spec whose quiescence check waits up to 60 s (later 20 s) and logs the time.
  - 8.4.1: 15 runs (two batches, load 16→3 and 4→14). 12 cleared every check in 1.83–1.96 s
    (2 extra workers at build exit). 3 runs had 1 of the 2 workers still alive (at 60 s once, at 20 s
    twice); `worker.evaluate` on it did not answer within 3 s: its JS thread is blocked.
  - 8.0.16 (binding 1.0.3, `bu-vite8`): 5 runs, 15/15 checks cleared in 1.9–4.0 s (2–3 extra workers).
- After the build the owner is healthy and the build's exit is settled (the spec's earlier assertions
  pass), so the leak is a thread, not the `vite` process.

Not known (≤ 30 min of reading, no fix): what the blocked worker waits on. Candidates, unverified:
a rolldown thread parked in `Atomics.wait` (1.3.4's pthread parker) when its process exits; thread
retirement at process exit goes through a non-SIGKILL terminate (`process-manager.ts`
`terminateDescendants` / `retirePeerDescendants`), whose output cut needs the worker's cooperation, and
a stranded cut cannot be escalated (`kernel/sigkill-escalation-after-accepted-outcome`).

Dependent: moving `vite-build-failure-containment.fault` to `bu-vite-8.4.1` closes #565
(`playground/vite-build-rolldown-wasi-hang`); Workbench lifecycle (it checks kernel workers leave) and
the product default `DEFAULT_VITE8_VERSION` follow. Compat ⚠️: `vite-command.md` row "Vite 8.4.1 build
(binding 1.3.4): a kernel worker can outlive `vite build`".
