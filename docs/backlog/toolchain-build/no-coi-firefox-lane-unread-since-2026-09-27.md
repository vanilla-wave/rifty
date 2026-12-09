---
area: toolchain-build
status: draft
title: The no-COI Firefox lane has had no reading since 2026-09-27; two of its tests are red locally
created: 2026-12-07
why: Firefox is a verified tier (ADR-0469), but the only no-COI Firefox reading is one branch dispatch 71 days old, and a local run now shows two reds that no CI reading can classify.
sources: [ADR-0469, .github/workflows/ci-cross-browser.yml, docs/backlog/playground/reference/browser-floor-cross-engine-evidence.md, "gh run view 36356372850 / 36410411879 / 39457215611", "PR #662 (commit 7f826eaca message, ready report)"]
code: [tests/no-coi/no-coi-sandbox-build-loop.spec.ts, tests/no-coi/no-coi-warm-open.spec.ts]
---

## Context

Finding, observed 2026-12-07 during the PR #662 ready report.

**CI readings** (`gh run view`).
- `ci-cross-browser.yml` is `workflow_dispatch` only. This follows the user's decision recorded in ADR-0469 (2026-09-27): manual dispatch, no schedule, no release gate. The cron was removed in PR #362.
- The one run that carries `no-coi / firefox` is 36356372850, from 2026-09-27:
  - It was a dispatch on `t3code/research-browser-support` at `850eeee26`, which is now on main.
  - Its job logs have expired.
  - Per the tally in `browser-floor-cross-engine-evidence.md` §Named manual CI run, it went 109/110, and the one red was resident port 5196 (test-infra).
- The last run on `main` is 36410411879, a `schedule` run from 2026-09-28 at `f112e5f35`.
  - It predates the no-COI lane.
  - It has only e2e jobs (chromium, firefox, webkit), and all three concluded failure.
- The only runs since are 3 dispatches on `t3/pr379-linux-probe` (2026-10-20), all chromium-only.

**Local reading.**
- Commit `7f826eaca` (PR #662 branch), Playwright 1.60.0, firefox-1522 / webkit-2287, WSL2 (kernel 6.18), 20 cpus, 27 GiB.
- Each spec ran alone with `--workers=1`, and the config ran every project.
- Load was not recorded at run time. Other worktrees' vitest and tsc ran during the session.
- The chromium project passed every test in both files.

Reds:
- `no-coi-sandbox-build-loop.spec.ts:2443` "threaded-WASM: Vite 8 Rolldown fails at the unavailable Worker boundary". Firefox 20/21 in the file.
  - Expected substring: `Error: WASI binding not found and NAPI_RS_FORCE_WASI is set to error`.
  - Received: it starts with stack frames and has no `Name: message` header: `NotImplementedError@http://127.0.0.1:5411/@fs/…/packages/io/src/errors.ts:6:5` → `Worker@…/runtime-js/src/builtins/worker_threads.ts:82:13` → `onCreateWorker@/vite8/node_modules/@rolldown/binding-wasm32-wasi/rolldown-binding.wasi.cjs:62:20` → emnapi frames.
  - At `850eeee26` the subject existed under another title and assertions (`:2422`, "… fails at named boundary — designed RED", asserting shared WebAssembly.Memory / cross-origin isolation text). The current title and assertion did not exist there.
- `no-coi-warm-open.spec.ts:92` "full page warm-open activates Vite and preserves dependency edits until explicit cached repair". Firefox 12/13 in the file.
  - At line 117, `invoke(page, 'build', [root])` returned `exitCode: 1`; expected 0.
  - Lines 115–116 passed: the registry request count and the durable tree are unchanged.
  - The assertion diff shows only `exitCode`; the trace was not opened.
  - The 2026-09-27 tally lists this test as not red.
  - In that day's local Firefox run it was red with a different signature (`page.evaluate` lost its execution context) and passed on an isolated repeat.

**Registry events.**
- In the build-loop file, the Firefox window logged allowlisted live reads: its build-parity subject.
- In the warm-open file it logged none.
- Neither file logged a refusal, a stray read or an outage.

**WebKit.** Locally it cannot launch: `browserType.launch` reports missing host libraries (`libgtk-4.so.1`, `libgraphene-1.0.so.0`, `libxslt.so.1`, `libevent-2.1.so.7`, …). Every webkit row is red for that reason. That is a harness fact, not a reading.

**PR #662 locks.** Replaying main's npm lock through `tests/registry-locks/write-locks.ts` in each scenario's tier reproduces each committed lock byte for byte (PR #662 ready report). So the lock files these specs install from equal main's replay result.

Related: `playground/firefox-coi-playground-boot-stall.md` (COI lane), `distribution/webkit-support-probe-opfs-clone.md`, `vfs/webkit-opfs-contention-error.md`.

## Decision

- 2026-12-08 — user: the lane is not run («не гоняем»). No reading cadence and no classifier of reds between readings; do not re-ask. The last Firefox reading stays 2026-09-27 (no-COI 109/110, run 36356372850); the open forks below stay open: no CI reading will settle them.

## Question

**owner: user** (lane cadence is the ADR-0469 decision).
- What reading cadence, if any, is intended for the verified tier's no-COI Firefox lane?
- Who classifies reds that appear between readings?

Open forks, each settled only by a CI reading:
- threaded-WASM, a hypothesis: SpiderMonkey's `error.stack` has no `Name: message` header. Does rifty then print an uncaught worker error without its message, a product gap on a verified tier? Or does only the spec's substring miss?
- warm-open: a reproducible build failure, or a load-dependent red like the 2026-09-27 one?
