---
area: distribution
status: draft
title: Isolate host — an error in the turn an async WebAssembly compile settles is not reported, exit 0
created: 2026-11-26
why: Silent false success — `WebAssembly.instantiate(bytes).then((o) => use(o))` with a throwing `use` exits 1 with a report in Node and 0 with nothing here; model-written code sees a run that succeeded.
user_story: As a Node service running model-written code in an isolate-host sandbox, I want an error thrown in the continuation of `WebAssembly.instantiate` to fail the run with its report as `node` does, but today the run ends with exit 0 and empty stderr.
sources: [docs/adr/runtime-js/0529-count-host-task-async-node-surface-requests-in-child-realm-keepalive.md, docs/public/compat/isolate-host.md, PR-485]
code: [packages/isolate-guest/src/guest/entry.ts, packages/isolate-host/src/child/main.ts, packages/isolate-host/tests/async-wasm.test.ts]
---

## Context

Closed by PR #486 (2026-11-30, merged with PR #485): every shape below is Node's in `async-wasm.test.ts` (the 26 declared
lanes and the race rows are strict parity rows now) and in the exit differential's `settled:*` cells. Left elsewhere: one
loss in 3 522 runs under 3× overload, since found to be V8’s posted GC (`distribution/isolate-host-unhandled-rejection-lost-to-gc`). The
manager deletes this item with PR #486's done items.

PR #485 delivered the first part of this item: a pending `WebAssembly.compile`/`instantiate` holds the run
until it settles and its continuation runs (`@hyzyla/pdfium` README code prints Node's text). What remains,
found by that PR's last outside round and re-measured 2026-11-30 (linux-x64, Node v24.16.0, `a1840a587`,
`runCode` and `exec`; one-function and 12 MB modules of
`packages/isolate-host/tests/fixtures/wasm/module-bytes.cjs`):

- `WebAssembly.compile(bytes).then(() => { throw … })`, the same after `instantiate`,
  `instantiate(bytes).then((o) => o.instance.exports.nope())`, `.then().then(throw)`, `.then(async throw)`,
  `.finally(throw)`, `.then(() => { Promise.reject(…) })`, nothing else pending: Node exit 1 + report; here
  the continuation's output, exit 0, empty stderr: 1320 of 1320 runs idle, 879 of 880 under 24 busy loops. `process.on('unhandledRejection')`: Node runs
  it (exit 7 in the row), here never.
- `await WebAssembly.compile(bytes); throw …` and an unsubscribed failing compile: a race, most runs report
  (rates: compat row, `async-wasm.test.ts`).
- Reported with a 50 ms timer pending: 120/120 idle, 79/80 loaded; `Promise.resolve().then(throw)` (no
  compile): 120/120, 80/80.

`main` `0e6fe48a7` (no hold): the one-function shapes are lost the same way, 20/20; with the 12 MB module
the continuation does not run at all. So PR #485 makes no shape worse and 12 MB runs; its error is lost.

Class and owner: the unhandled-rejection report reaching the guest after the run's terminal —
`distribution/isolate-host-rejection-in-exit-listener-exits-0` / PR #486. PR #485 merged locally
with PR #486's `cac356d64` (2026-11-30, not pushed): all 26 declared rows give Node's outcome, 5/5 runs each,
the other 61 rows of the file pass. Why a `.then` chain loses every
time and an `await` rarely: not established. Pins: `async-wasm.test.ts` «declared: an error in the turn a
compile settles is not reported» goes red when the report arrives.

## Challenge

challenge: 2026-11-26 — not run (factual capture)
