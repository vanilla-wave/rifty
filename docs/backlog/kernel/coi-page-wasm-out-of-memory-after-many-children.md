---
area: kernel
status: draft
title: Do child realms of one Workbench page keep Wasm memory after they exit?
created: 2026-11-30
why: after about 120 short programs on one COI page every further `node` child failed at boot with a Wasm out-of-memory; a long-lived Workbench session may reach it too (not tried), and the test now avoids it by using more pages
sources: [PR-494, PR-487, docs/backlog/kernel/nested-worker-notice-drop-residuals.md]
code: [tests/browser-unit/node-file-parity.spec.ts, packages/runtime-js/src/module-loader/cjs-static-exports.ts]
---

## Context

Measured, PR CI, `tests/browser-unit/node-file-parity.spec.ts` (COI Workbench, Chromium 148.0.7778.96):

| head | programs on one page | result |
|---|---|---|
| `8a7a83793` | 132 | green |
| `97f7ceffe` (run 46297766190) | 134 | the last 14 in order, 121st to 134th, each `RangeError: WebAssembly.Instance(): Out of memory: Cannot allocate Wasm memory for new instance` at `cjs-module-lexer`'s `initSync` (`cjs-static-exports.ts`, run when a child's realm loads it) |
| `b89cd650b`, `83543c60c` | 67 + 67 + 34 (three pages) | green |

One red run on one head; a second run at 134 was cancelled before it reported. Main's own comment
(`52304a9b7`, PR #487) says that on one dev machine (27 GB) one page for both its lists ran out, and
main's list alone did too. Not reproduced by this item's author; a probe on main (sequential children
of one parent) was cancelled before it ran.

Another thread's measurements, added 2026-11-30 (passed on by the manager; not rerun here):

- CI, PR #497, head `efca2e5e4`, run 46337539866, job 141581509476 (`browser-unit-chromium (suite)`,
  ubuntu-24.04), the same test: programs 120–122 of 122 (`module-not-found-package`, `esm-throw`,
  `esm-syntax-error`) failed with the same error at `initSync` from `cjs-static-exports.ts` (403 passed,
  1 failed). That PR had added three programs to main's list, so main's comment that CI had not run out
  no longer held (the comment is gone from the spec, PR #494).
- This machine (27 GB), that one test, that PR merged with main `59b6399e6`, 2 runs each, alternating:
  with the three programs 0 and 0 errors (load at start 2.2, 7.2); without them, main's list, 11 and 7
  (load 7.1, 30.0). The loads differ between cells: this shows main's list running out on this machine
  without the extra programs; it is not a rate and not a comparison of the two lists.
- The same thread saw 8 such rows twice locally on 2026-11-29 and did not report it then.

Cause: not established. PR #494 split the test into pages; that is not a fix. Trap
`nested-worker-notice-drop` and `kernel/nested-worker-notice-drop-residuals` are about Workers
Chromium retains; no measurement links them to this failure.

## Question

- (open) Do child realms keep Wasm memory after exit? If so, which ones (retained Workers, or
  memory outliving a terminated Worker), and does the same limit meet a real Workbench session?
- (open) If not, what used up the page's Wasm memory?

Owner: kernel process lifecycle. Trigger: the same error on any page, or rows added to a page of the
spec. Next probe: sequential `node` children on one Workbench page on main, the first failing index
and the live Worker count (`page.workers()`).

Dedup: titles, `code:`, maps, traps, declined concepts (2026-11-30): no item owns it;
`nested-worker-notice-drop-residuals` is the nearest and has no memory measurement.

## Challenge

challenge: 2026-11-30 — none (finding capture; README §Challenge)
