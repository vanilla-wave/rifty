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
