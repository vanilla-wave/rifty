---
area: runtime-js
status: draft
title: node -e unhandled rejection fails at the next drain check, not at the microtask checkpoint
created: 2026-11-18
why: Node exits on an unhandled rejection right after the microtask queue drains; rifty's eval lifecycle lets other pending tasks run first.
sources: [docs/public/compat/isolate-host.md]
code: [packages/runtime-js/src/internal/event-loop-keepalive.ts]
---

## Context

Sandbox (ADR-0568): a member of the lifecycle class, compat ⚠️ (row "A run's lifecycle and exit status", measured in `reference/isolate-host-sandbox-lifecycle-class.md`). Owner: runtime-js. Trigger: the next change to the eval lifecycle's rejection check, or a sandbox consumer finding a file written after an unhandled rejection.

Node v24.16.0, `node -e "const p = Promise.reject(new Error('x')); setTimeout(() => p.catch(() => console.log('late-caught')), 1)"`
(or `setImmediate`) → stdout empty, `[eval]` diagnostic, status 1 (at 10 ms both agree). rifty (isolate host, ADR-0557;
the eval drain lifecycle is shared with the browser `node -e` path) prints
`late-caught` before the same diagnostic and status 1. Separately (fixed in the isolate host 2026-11-29 — Node's status and diagnostic, the
listener's microtasks run: PR #486; the browser hosts unchecked)
`node -e "process.on('exit', () => { Promise.reject(new Error('x')) })"` →
Node status 1 with a diagnostic; rifty status 0, nothing printed (found by the
isolate-host Final+GREEN review); microtasks queued inside an `'exit'` listener
are dropped too (`process.on('exit', () => Promise.reject(1).catch(() => console.log('caught')))`
→ Node prints `caught`, rifty does not). The late-catch evidence was collected
in the isolate host, where isolated-vm adds ~10 ms before reporting a plain
rejection (instrumented child: catch @268 ms, report @280 ms); reproduce on
the browser `node -e` path before fixing here. Also: a handler chained after a
`fs.promises` call (`const p = Promise.reject(e); fs.promises.readFile('/nope').catch(() => {}).then(() => p.catch(…))`)
attaches before the unhandled check because rifty's `fs.promises` settles in
microtasks → exit 0, Node 1. Open: whether the rejection should
terminate before the next macrotask in every realm (kernel child, no-COI,
isolate) — `awaitDrain` owner.

PR #468 (2026-11-26), isolate: `fs.write(fd, 'data', cb)` + `Promise.reject(…)` in one tick = Node
(no callback; `fs-io-turn.test.ts`). With a self-chaining `fs.write` loop and a `setImmediate` loop
beside it (each capped at 2000): Node 0, 0; main `c2250727d` 2000 callbacks, 1 immediate; PR #468 0
callbacks, 1 immediate (`runCode` 10/10, sandbox 8/8): the late report lets one host turn run.

2026-11-29 (`runtime-js/next-tick-order-as-node` probes), no listener:
`Promise.reject(new Error('x')); setImmediate(() => console.log('imm')); setTimeout(() => console.log('timer'), 0)`
— Node stdout `""`, exit 1 (20/20); isolate `runCode` / `exec` `imm`, `timer`, exit 1 (5/5).

2026-11-30 (PR #486 round 6, linux-x64, Node v24.16.0, isolate, counts of `compile(bytes).then(() => { throw … })` re-measured on the branch): a report that comes after the drain ended has Node's text but not
Node's status once `exitCode` is in play, as on `main`: `process.exitCode = 0` before `WebAssembly.compile(<invalid>)`
exits 0 in 125 of 482 runs under load (review) (`main` 124 of 514; the one miss on an idle machine, in 80 runs, was
`WebAssembly.instantiate(<invalid>)`), before `compile(bytes).then(() => { throw … })` in 20 of 20 per lane, and so does `process.on('exit', (c) => { process.exitCode = c })` before it in 10 of 10 per lane (rifty 0 with the report), and
`(c) => process.exit(c)` in 10 of 10 (rifty 0, stderr empty); Node 1 in each, `main` 0 with nothing printed; without `exitCode` in
play the branch is Node's (1, the report). Read, not proven: the drain's `'exit'` ran first, with 0, and the listener wrote 0. Compat isolate-host.md «Async WebAssembly» ⚠️.

2026-12-06, #553: `DECLARED_ROWS['captured-rejection-push-replaced']` (`isolate-host/tests/node-events-suite.ts`) printed at
20 ms what its `unhandledRejection` listener collected and lost the race: `\n` for `unhandled guest push\n` in CI runs
46696012453 (2026-12-01, main), 47208370725 and 47223019909 (2026-12-03, PR, main), 47680264688 (2026-12-06, PR). linux-x64
WSL, main `c2b1ea7df`, `runCode`: `process.on('unhandledRejection', …); const h = Promise.reject(…); setTimeout(…, 0 / 5 / 10 / 30)`
→ Node `U T0 T5 T10 T30` 20/20, isolate `T0 T5 T10 U T30` 19/20 (`U` last 1/20). The row's ms left between report and
print (negative: after it): примерно 2–4 alone, median −14 at 8 concurrent, −39 (min −339) at 8 concurrent beside 20 CPU
spinners; lost 9/50, 45/50, 49/50 — a held promise alike, a 2000 ms print 0 in each. Its listeners print themselves since
(branch `t3/events-row-553`). Same class, left (its fix differs; `check:test-oracles` does not read guest code in strings):
- `events/poison-all` (parity case, `node-events-rows.test.ts`): its two reports print with the rest at 200 ms; ms left
  median примерно 150 under that load, min 92 over 200 reports, once −191 in a heavier mixed run.
- `parity.test.ts` declared `Promise.reject(new Error('x')); setTimeout(() => process.exit(0))` (pins exit 0: the timer
  must win): the report 0–127 ms after a 0 ms timer, never before it; exit 0 150/150 under that load.

## Challenge

challenge: 2026-11-18 — finding capture; no premise critic (README §Challenge)

With a listener (isolate `runCode`, 20 runs each, main `4f5ef7884` and PR #482 alike, quiet machine, 2026-11-30):
`process.on('unhandledRejection', r => console.log('uR', r)); Promise.reject(1); setTimeout(() => console.log('t5'), 5); setTimeout(() => console.log('t0'), 0); setImmediate(() => console.log('imm'))`
→ Node v24.16.0 `node -e`: `uR 1` / `t0` / `imm` / `t5`; isolate: `imm` / `t0` / `uR 1` / `t5` (main 15,
#482 13), `imm` / `uR 1` / `t0` / `t5` (5, 6), `t0` / `imm` / `uR 1` / `t5` (0, 1): `uR` after the
immediate, its place among the 0–1 ms timers varies; after longer synchronous work it comes after a
10 ms timer too (`events/poison-all` settles 200 ms for it).

2026-12-07 (`runtime-js/isolate-esm-files`), ES module shape, isolate `sandbox.exec` vs Node v24.16.0: `main.mjs`
`const p = import('./t.mjs'); await new Promise((r) => setTimeout(r, 1)); try { await p } catch (e) { console.log('late', e.message) }`
with `t.mjs` throwing → Node exit 1, `Error: inner`, stdout empty (20 plain + 20 beside a busy loop); the guest exit 1,
`Error: inner`, stdout `late inner\n` or empty — the `catch` may run before the report. Pinned row of
`packages/isolate-host/tests/esm-files-rows.ts` (both guest outcomes), owner this item.
