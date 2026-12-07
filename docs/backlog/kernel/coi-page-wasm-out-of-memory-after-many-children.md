---
area: kernel
status: draft
title: Do child realms of one Workbench page keep Wasm memory after they exit?
created: 2026-11-30
why: after about a hundred short programs on one COI page a run of `node` children fails at boot with a Wasm out-of-memory (in one run on one page 140–150 of 153 failed and 151–153 ran); main's CI went red on it, and a long-lived Workbench session may reach it too (not tried)
sources: [PR-487, PR-494, PR-497, PR-509, PR-614, docs/backlog/kernel/nested-worker-notice-drop-residuals.md]
code: [tests/browser-unit/node-file-parity.spec.ts, packages/runtime-js/src/module-loader/cjs-static-exports.ts, packages/runtime-js/src/builtins/vm/quickjs-loader.ts]
---

## Context

Measured, `tests/browser-unit/node-file-parity.spec.ts` (COI Workbench), Chromium 148.0.7778.96. «Page» =
one browser page and owner; each failing program is a child that fails at boot. CI (`ubuntu-24.04`,
`browser-unit-chromium (suite)`):

| head, run | programs on the page | result |
|---|---|---|
| PR #494 `8a7a83793` | 132 | green |
| PR #494 `97f7ceffe`, run 46297766190 | 134 | the last 14, `WebAssembly.Instance(): Out of memory: Cannot allocate Wasm memory for new instance` at `cjs-module-lexer`'s `initSync` (`cjs-static-exports.ts`) |
| PR #497 `efca2e5e4`, run 46337539866, job 141581509476 | 122 | programs 120–122, the same error and place (403 passed, 1 failed) |
| PR #509 `f1a37e280`, run 46333803268, attempt 1 (job 141572119974) | 119 | the last 4, the same error; attempt 2 of the run: this spec green (the run was cancelled later); the next head `bd9798271`: green |
| main `59b6399e6`, run 46343466349, job 141600610760 | 119 | the last 15 (105th on), another error: `WebAssembly.Memory(): could not allocate memory` in QuickJS (`ensureVmEngineReady`, `quickjs-loader.ts`) |
| PR #494 `b89cd650b`, `83543c60c` | 67, 67, 34 | green |
| PR #494 `7fa399d28` | 68, 67, 34 | green |

This machine (WSL2, 27 GB, 20 CPUs), 2026-11-30, main `4f5ef7884` plus the paging, the whole spec (153
programs), in order: pages of 60, 60, 33 — green twice, 0 errors (1-minute load at start 2.0, then 4.2);
all 153 on one page (`PAGE_PROGRAMS` 1000) — programs 140–150 failed with the first error
(`WebAssembly.Instance()`), 151–153 ran (load at start 65, so not a comparison of the two).

The isolate manager's count, 2026-11-30 (passed on by the manager, not re-read here): of 16
`browser-unit-chromium (suite)` runs read at their first attempt (01:13–04:52 UTC, several branches and
main) 6 were red. In 5 the red was this spec (heads `f1a37e280`, `4d8a8c1c0`, `59b6399e6`, `efca2e5e4`,
`a4b46078d`), 4 of those with `Cannot allocate Wasm memory` (`59b6399e6` differs: the table above); the
sixth, `f0d2b8eb8`, was `vite-build-failure-containment.fault.spec.ts:77`, unrelated. `efca2e5e4` and
main `59b6399e6` contain neither PR #504 nor PR #509.

Heads are not a series: 132 was green while 119 was red on main, so the program count alone does not
decide it, and red or green flips on one head (PR #509). Other machines' counts:

- `52304a9b7` (PR #487), a dev machine of 27 GB: one page for both of main's lists ran out, and main's
  list alone did too (its comment «CI has not» no longer held, gone with this change).
- Another thread, 2026-11-30 (passed on by the manager, not rerun here), a machine of 27 GB, that one test,
  PR #497 merged with main `59b6399e6`, 2 runs each, alternating: with three more programs 0 and 0 errors
  (load at start 2.2, 7.2); without them, main's list, 11 and 7 (load 7.1, 30.0). The loads differ between
  cells: this shows main's list running out on that machine without the extra programs; it is not a rate
  and not a comparison of the two lists. The same thread saw 8 such rows twice on 2026-11-29.

Cause: not established. Pages of at most `PAGE_PROGRAMS` (spec) relieve the page, they do not fix the
retention (if there is one): a page in a product session is not paged. Trap `nested-worker-notice-drop`
and `kernel/nested-worker-notice-drop-residuals` are about Workers Chromium retains; no measurement links
them to this failure.

Realm lifetime after an explicit `exit()` (#614 review, 2026-12-07; browser-unit dev, this machine,
Chromium headless 1223, one page, 3 rounds each, main `5dbf7d077` and #614 `aca485c82` the same): a `node`
child's Worker outlives `process.exit(0)` by about 2 s — extra Workers 1 / 1 / 0 at 0 / 1.8 / 2.5 s after the
command ends (natural end: 0 / 0 / 0); 12 such children in sequence peak at 4–5 extra Workers (main 5, 5, 5;
#614 5, 5, 4). Not established why the realm is still busy on main. #614 parks it in `Atomics.wait`: Chromium
ends a busy Worker by forcible termination ~2 s after `terminate()`; a probe page (one Worker, 3 runs each)
gave 2.0 s whether it waits with no timeout, is woken by `Atomics.notify` after `terminate()`, or waits 5 ms
per loop turn — an idle Worker 0 s — so neither shortens it.

## Question

- (open) Do child realms keep Wasm memory after exit? If so, which (retained Workers, or memory outliving
  a terminated Worker), and does the same limit meet a real Workbench session?
- (open) If not, what used up the page's Wasm memory? Two different allocations failed (the lexer's
  instance, QuickJS's memory).

Owner: kernel process lifecycle. Trigger: the same error on any page, or a larger `PAGE_PROGRAMS`. Next
probe: sequential `node` children on one Workbench page on main: the first failing index, the live
Worker count (`page.workers()`), and the same after a page reload.

Dedup (2026-11-30): titles, `code:`, maps, traps, declined concepts: no item owns it;
`nested-worker-notice-drop-residuals` is the nearest and has no memory measurement.

## Challenge

challenge: 2026-11-30 — none (finding capture; README §Challenge)
