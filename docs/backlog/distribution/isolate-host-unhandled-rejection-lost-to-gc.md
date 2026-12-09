---
area: distribution
status: draft
title: Isolate host — an unhandled rejection whose promise a young GC collects before its task ends still exits 0 with no diagnostic past the young generation's room
created: 2026-11-19
why: A silent false success in merged code: Node exits 1 with the rejection's report; runCode and the README embedder exit 0, stderr empty.
user_story: As a service running model-generated code that rejects a promise and then allocates more than about 8 MiB in that turn (or crosses a young GC by its phase), I want Node's exit 1 and the error so the model can fix it, but today runCode reports a clean exit 0.
sources: [docs/backlog/distribution/reference/isolate-host-unhandled-rejection-lost-to-gc/README.md, docs/public/compat/isolate-host.md, docs/adr/distribution/0557-run-guest-code-in-a-disposable-child-process-holding-a-rifty-v8-isolate-isolated-vm.md]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-guest/README.md]
---

## Context

What is left, 2026-12-09 (PR «lost-rejection mitigation»; linux-x64 WSL, 20 CPUs, Node v24.16.0, isolated-vm 7.0.2; `main` `0295d0daa`
before → the PR's head; probes in `reference/isolate-host-unhandled-rejection-lost-to-gc/`, one run per cell, load beside each in its README).
From a limit of 128 MiB the worker gives each isolate Node's own young generation — 16 MiB semi-spaces — carved from the old
generation, so the heap size isolated-vm derives from `memoryLimitMb` is unchanged (`child/main.ts` `youngRoom`; V8 flags set before
each isolate); what it admits is not: whether a program over its limit completes moves by shape, both ways (README §API). Below 128 isolated-vm's own
sizing: the first cut (a sixth of the heap below 96) ended programs under their limit (cross-review 2026-12-09; ADR-0557 Corrections).
A young GC then comes after about 16 MiB of allocation, not 2 (default limit). Still lost:
- a rejection followed, in its turn (rifty's natural exit included), by more allocation than the young generation has left: every
  time past about 8 MiB after a fresh start at the default limit (`exec` and sandbox over a template 7.75 MiB kept, 8 lost; `runCode`
  8.0 / 8.25), at 128 7.5 / 8.5 (`exec`); before, and below 128 now: about 1 MiB at the default (`room.mjs`);
- a smaller window that a young GC falls into by the heap's phase — about window / 16 MiB of programs, each such program every run (cross-review: head lost 4 of 4 at exactly 4 of 81 prior-work points, in both series, one more 1 of 4): an async throw after 0–40 MB of
  prior work then 64 / 512 KB, `exec`: 5 / 42 of 1001 (before 50 / 360); with nothing after it 0 of 1001 (before 6) (`wide.mjs`);
- the user rate (`user.mjs`, seven ordinary crash shapes after 0–2.4 MB of prior work, 714 runs a cell, `exec` / `runCode` / sandbox
  over a template × 1 / 4 / 8 concurrent): default limit 0 of 6 426 (before 428: «512 KB allocated after the rejection» 43–49 of 102
  a cell, the six others 0–5 of 612); near the floors (`exec`, template at 16, `runCode` at 12) 78–86 a cell as before (the first cut's
  sixth of the heap: 23–40; cross-review rerun at 4 at once: 39–41 of 357, before 39–40); `exec` at 128: 0 of 357 (before 39);
- `lost.mjs`: `form` 0 of 600 (before 40: `duplex-web-bridge` 40 of 40), `sweep` 0 of 2010 (before 7), `ordinary` 0 of 1344 (0);
- every embedder of `@riftydev/isolate-guest` without the flags (its README §isolated-vm versions and other embedders).
Rows: `tests/rejection-allocation-gc.test.ts` (three programs × three lanes, 3 MiB after the rejection: red without `youngRoom`).
Watched: `scripts/measure-edges.mjs` (room, and the seven shapes' losses). Costs: compat row, README §API, §Cost, §Sandbox
template; ADR-0557 Corrections 2026-12-09. Retirements (the 256 MiB line, unchanged), interleaved with `main` in one hold,
load 9–17: 80 xlsx runs over the four-library template on one worker retire it once on main (4 of 4 series), twice with this
(4 of 4); 20 rounds of 4 allocating `runCode`s spawn 1 new worker on main (4 of 4), 2–3 with this (cross-review, 2026-12-09, 5 pairs, load 8–11: main 1 each, head 2, 4, 3, 3, 3); 120 empty / pdf runs, 8 at
once (`retire-count.mjs`: retire frames 10, 9 vs 8, 11 of 16; 16 workers each) equal. A variant with 8 MiB semi-spaces (two
series each, same holds): retirements as main (xlsx 1, 1; `runCode` rounds 1, 1), 4 at once 210 MiB (main 196, 16 MiB 227), but
room about 1.5 MiB at the default (16 MiB: 8; main: 1) and «512 KB after the rejection» 12 of 51 lost (16 MiB: 0; main: about
half). Manager, 2026-12-09: 16 MiB and the line stay, the 8 MiB variant declined (Decisions).

Mechanism sweep (`fault-classes.md` §Class-kill), 2026-12-09: what on rifty's side could keep the report —
- hold the promise: the guest sees no promise V8 makes (async functions, `then`, `await`); `Context::SetPromiseHooks` is native only
  (a native module: the 2026-11-19 decision); `--allow-natives-syntax` would expose `%` runtime calls to guest code (refused);
  the inspector (`Debugger.setPauseOnExceptions('uncaught')`, `Runtime.queryObjects(Promise.prototype)` at each pause, the 2026-12-01
  spike's «px» variant; `inspector.mjs`, bare isolated-vm, load 6–9): closes it — an async throw then 512 KB after 0–2.4 MB, 0 of 51
  lost (pause alone 34, no inspector 36) — but an isolate with an inspector session crashed its process (SIGSEGV, exit 139) in 5 of 5
  processes beside 1 M live objects (cross-review, with a 3 s grace before the probe's own `process.exit`, which alone crashed 2 of 3 processes without an inspector: inspector 2 of 2, none 0 of 3), and each pause pins every promise of the heap until the group is
  released (a full heap walk each time; a long run keeps them all). Not shippable: a lost worker for a lost report;
- no GC in the window: a young generation the size of Node's (this PR; residue above); `--single-generation` is not settable in this
  build (no effect, a report still lost); `--max-old-space-size` does not override isolated-vm's constraints, `--max-heap-size` does
  (used to keep the heap size);
- shorten the window: a nested isolated-vm epilogue (a synchronous host call, the spike's «fl») reports before the turn's handlers are
  attached — reports a rejection handled later in the turn, Node's opposite; and did not lower the counts (spike, 8 vs 5–7);
- detect the loss: the record is gone, nothing is left to read.
History below: the cause and every earlier count.

Cause found and removed for runs without allocation, 2026-11-30 (PR #486 round 6, linux-x64, Node v24.16.0, isolated-vm 7.0.2, load 1–4).
V8 posts its young-generation GC as a platform task once the young heap reaches 80 % (`--minor-gc-task`); isolated-vm runs
platform tasks beside a host task, before `TaskEpilogue` reads its weak records, so a promise V8's own WebAssembly task rejected
and nobody holds was collected before its report. Which run loses is the heap's phase: 10 `settled:held` cells, a sandbox's
`exec`, 4 concurrent: `main` `769fb0d08` 282 of 25 596 (1.10 %), branch before the round 89 of 18 947 (0.47 %), in the middle of the round 849 of 24 397
(3.48 %); concurrency 1: 5 of 4 512 on `main` and 8 of 4 493 on the branch in the middle of the round; one statement `globalThis.__g=1;` before three of those
programs (the sandbox's `exec`, 4 concurrent): `main` 422 of 1 440, the branch (same build) 130 of 1 440; 2 KB kept alive before them: 0 of 8 280 in each of three builds. The worker's
`--no-minor-gc-task` (`child/main.ts`), same programs (a half with `globalThis.__g=1;`): 0 of 2 880 on each of two builds that lose
193 (the branch's, same build) and 436 (`main`) of 2 880 without it; then 0 of 24 070 on the branch. The
review's earlier counts: 64 of 15 000 and 116 of 15 000, 54 of 1 215 in an allocation sweep, 0 of 1 215 with a large semi-space.
Test: `tests/rejection-gc-task.test.ts` (RED 12 of 600 without the flag). Left: a GC an allocation triggers (the root cause below), and every embedder of
`@riftydev/isolate-guest` that does not set the flag (README «isolated-vm versions and other embedders»).

History — cell `settled:held:instantiate/await [file]` of
`packages/isolate-host/tests/exit-differential-cells.ts`, match a recurrence to it (PR #486 round 5, 2026-11-30, linux-x64, #485 + #509 merged locally, load 33–65): one report lost
in the family «a promise a host task settles, its continuation throws» — `setTimeout(() => {}, 100); (async () => { await
WebAssembly.instantiate(<8 bytes>); throw new Error('boom') })()`, `exec`: exit 0, stderr `''` (Node 1). 1 of 3522 runs over
80 cells at load 62 (Node 0 of 1761), 0 of 480 at load 11–33, then 0 of 14 976 in four focused shapes at load 59–65 (3744 of
them this one). An earlier 79 of 80 (load 30) did not record its cell. GC is not shown: allocation after the settle, kept
and unkept, lost 0 of 360; nor is a drain race excluded. Likely the cause above; this loss was not re-measured.

Recurrence 2026-12-06, allocation GC, not a GC task: CI run 47609972608 (isolate-host tests alone in their job), `async-wasm.test.ts`
`compile(12 MB module).then(throw) — sandbox exec`: stdout `ok\n`, exit 0, stderr `''` (Node 1, `Error: boom`). The compile
settled and its continuation ran (`ok`): the hold (ADR-0529) kept the run; the report was lost — consistent with this
ceiling (no other path found in the code: a late report still prints and exits 1), not observed in CI itself. Locally (branch `t3/async-wasm-exit-before-settle`,
linux-x64 WSL, load 17–21, isolated-vm 7.0.2, 8 concurrent `exec`), same program:
6 of 10 000 lost; the continuation's promise stored to a global (`globalThis.__p = …then(throw)`): 0 of 10 000; worker
`--no-incremental-marking-task` added: 3 of 10 000 (not distinguishable from 6; the allocation GC is shown by the forced-GC
and churn probes below, not by this flag); `queueMicrotask` of 2e5 escaping allocations after the throw: 357 of 400. Same
run, equal to Node in `exec` and `runCode`: `process.exit()` sync/timer/microtask beside a pending compile, `exitCode` set
beside a pending compile with no throw, a compile begun in a timer, a microtask or an `'exit'` listener, a caught compile
rejection rethrown, `instantiate(…).then(throw)`. Not equal, declared (compat «Async WebAssembly»,
`runtime-js/node-eval-unhandled-rejection-timing`): the CI row's own shape reports after `'exit'` ran with 0
(`process.on('exit', …)` sees 0, Node 1; `process.exitCode = 5` first exits 5, Node 1; 3/3, cross-review of PR #539).
Were flaky with #589: every `async-wasm.test.ts` row whose report was an unheld promise's — `await
compile/instantiate; throw`, every `.then(throw)` row (the `unhandledRejection`-listener ones too), `.then().then(throw)`,
`.then(async throw)`, `.finally(throw)`, `.then(() => { Promise.reject() })`, the TypeError and 50 ms-timer rows, the three
«a failing compile nobody subscribed to» rows (12 MB, builtins getter detaching, 6 bytes). Since 2026-12-06 (decision below)
each keeps its rejecting promise in a global, Node's program too (`.then(() => { Promise.reject() })` the inner promise; a
«nobody subscribed» copy stored with no handler, still unhandled): their subject is the hold, the continuation or the
delivery. The 20 programs, `exec` + `runCode`, 8 concurrent, load 7–11, linux-x64 WSL: held 0 of 10 000 lost, unheld 9 of
10 000 in the same run (all «nobody subscribed», builtins getter, `exec`); 2e5 escaping allocations queued after the throw:
held 0 of 1000, unheld 406 of 1000. Product mutants each held row still reds on (as the unheld file: the same 38 red under
the third): no hold (`hold` returns V8's promise: the 12 MB rows), the copy swallowing V8's rejection (the «nobody
subscribed» rows), the status loop's `NATURAL_EXIT` round and the drain's idle confirmation both gone (every held row but
the 50 ms timer's; either alone reds none), a rejection delivered while the loop runs dropped (the 50 ms timer row).
Left unheld, GC its subject: `rejection-gc-task.test.ts` — its residual is that flake, an allocation GC taking one of its
600 reports (0 of 24 070 measured with the flag, above). Left unheld and strict, the same residual: the exit
differential's `settled:*` cells (`exit-differential-cells.ts`, an empty module's continuation; their `held` is a timer
keeping the loop, not the promise; 1 loss of 3522 on record, before round 6). Narrower without #589 (not tried): the
platform task's report reaches the guest only after the drain (`runtime-js/node-eval-unhandled-rejection-timing`); delivering it before the drain ends would shorten the window
and remove the declared `exitCode`/`'exit'` difference, not close the loss.
A forced GC a few microtasks after the rejection loses it every time (`gc` from `--expose-gc`, set for the probe only):
bare isolated-vm, `Promise.resolve().then(() => { throw new Error('x') }); Promise.resolve().then(() => 0).then(() => 0).then(() => gc());`
0 reports of 200, the promise kept in a global 200 of 200 (`gc()` in the same synchronous turn, before the rejection
exists: 200 of 200; in the next microtask after it: 0 of 200, 2026-12-06). Through the worker, a wasm continuation throwing then that chain: `exec` lost 100 of 100 (compile 12 MB, compile one-function, `await
instantiate`, with an `unhandledRejection` listener), kept in a global 0 of 100; `runCode` 0 of 100 — `-e` keeps the script's
completion value (`node-entry.ts` `completion`), the chain itself when it is the last statement; a timer's `Promise.reject` then
the chain lost 100 of 100 in both.

Sandbox (ADR-0568): a member of the lifecycle class, compat ⚠️ (row "A run's lifecycle and exit status", measured in `reference/isolate-host-sandbox-lifecycle-class.md`). Owner: distribution (isolate host). Trigger: an isolated-vm release fixing laverdet/isolated-vm#589, or a sandbox consumer reading exit 0 for it.

Found in cross-review round 2 of PR #412 (2026-11-19, macOS arm64, Node v24.16.0, isolated-vm 7.0.2):
`Promise.reject(new Error('x')); const e = Date.now() + 10; while (Date.now() < e);` → `node -e` exit 1
with the diagnostic, `runCode` exit 0, stderr `''`; with `+ 2`, exit 1.

Root cause (verified 2026-11-19 @ 9b948d757, not timing): isolated-vm records an unhandled
rejection by **weak** handle (`src/isolate/environment.cc:155`,
`unhandled_promise_rejections.back().SetWeak()`) and reports the list at the end of the isolate
task (`TaskEpilogue`). A GC in between collects an unreferenced promise, the record goes empty,
`onUnhandledRejection` is never called — the report is lost, not late. Busy-waiting is a GC dial
(`Date.now()` allocates HeapNumbers). Evidence:

- bare isolated-vm, no rifty (`node --expose-gc`, `evalSync`, handler counts reports):
  `Promise.reject(1)` → 1; `Promise.reject(1); gc()` → 0; `globalThis.p = Promise.reject(1); gc()` → 1;
  `Promise.reject(1)` + 10 ms busy → 0; + 2 ms → 1.
- `runCode`, 3 runs each: reference held + 10 ms busy → exit 1 3/3; unheld + 2e6 object allocations
  → exit 0 3/3; unheld + a 3e7-iteration integer loop (no allocation) → exit 1 3/3.
- isolated-vm 7.0.2 rebuilt from source without `SetWeak()`: bare counts 1/1/1, `.catch` + `gc()`
  still 0 (handled stays handled); corpus rows `reject-then-*` all green for `runCode` and the
  README embedder (40/40), red on the stock prebuild (23 rows; the first RED set @ f405533a7, busy-wait rows since dropped).

Independent re-check 2026-11-19 (second agent, from scratch, bare isolated-vm 7.0.2): under GC pressure 0/12
reports stock, 12/12 without `SetWeak()`, Node 24 12/12 on the same code. Also found:

- `TaskEpilogue` is skipped when a task's body throws (`src/isolate/three_phase_task.cc:182,201,253-264,332`):
  records then wait for the next completed task's epilogue or the isolate's disposal
  (`environment.cc:452` `clear()`). Without `SetWeak()` they are strong meanwhile (64 promises / ~8 MiB survived
  a GC into the next task, then reported). In this host the isolate lives one call and is disposed at its terminal
  frame, and the records sit in the call's own heap (`memoryLimitMb`): retention is bounded by the call. Guest
  tasks do not throw out of the body (`run` and `fireTimer` catch; probe @ f405533a7 of six fatal/exit rows logged
  no escaped `fire`); a record that arrives after the terminal is dropped (`Isolate is disposed`), status already
  Node's in those rows.
- `SetWeak()` came with the #252 leak fix (`8a3ace674bce`, 2021) together with
  `CopyablePersistentTraits`: the leak was the drained list's `Persistent`s never resetting in their destructor.
  The list is `v8::Global` now (resets on destruction) and drained every completed task; upstream's #252
  regression (`tests/promise-error.js`) passes with and without the patch.
- Without `onUnhandledRejection` (isolated-vm 6.2.0, or 7 without the hook) the same loss turns the call's
  rejection into a normal result (`evalSync` returns its value).
- Rejected alternative without a fork: an `ivm.NativeModule` installing `Context::SetPromiseHooks` that roots
  the context's promises reports 12/12, but roots every promise (settled ones too) until the context dies and
  is still rifty-owned native code built per platform — a fork's cost with a leak on top.
- Upstream: npm `latest` 7.0.2; `main` @ d180c553 has the same line; no issue or PR about GC loss.
- Rejected 2026-12-06 (manager): a static rule refusing an isolate-host row that expects a rejection's report from an
  unheld promise — blind to rejections born inside libraries (zlib scenario's `ws`/`unzipper` programs); a forced-GC
  lane (the sweep below) would see them, at a whole suite's cost: not built either.
- #553 checked 2026-12-06: not this ceiling — a race with the late delivery (`runtime-js/node-eval-unhandled-rejection-timing`).

No guest-realm or host-JS fix is causal: V8 creates the promises (async functions, `then`), only
the embedder's `PromiseRejectCallback` sees them, and isolated-vm owns it; rifty narrows the window (sweep above).
Every isolated-vm embedder of `@riftydev/isolate-guest` has it.

Neighbours checked, different causes (no report is lost to a GC; the lifecycle after it misbehaves):
`isolate-host-uncaught-throw-waits-for-microtask-checkpoint`; `runtime-js/node-eval-unhandled-rejection-timing`
and `late-unhandled-rejection-drain` are rifty lifecycle/browser paths.

Pinned: `packages/isolate-host/tests/corpus.ts` rows `reject-then-gc`, `reject-new-promise-then-gc`,
`reject-async-fn-then-gc`, `reject-in-timer-then-gc` run as expected failures (ceiling) in the runCode and
README-embedder lanes; a fixed isolated-vm turns them red (checked with the rebuilt addon: exactly these 8 tests).
Deterministic, `tests/isolated-vm-589.test.ts` (2026-12-06): bare isolated-vm in a `node --expose-gc` child, the isolate's
`gc()` a few microtasks after `Promise.resolve().then(throw)`, before the epilogue: unheld 0 of 200 reports, held 200 of
200, the same microtask chain unheld without `gc()` 200 of 200; #589's fix should turn the unheld arm red (the kill
condition; by the mechanism, not tried with a fixed addon).
Their churn stores each object to a global: with a non-escaping `let a; … a = { i }` inside the timer callback the
optimizing tiers drop the allocations once the loop tiers up, which depends on load, so no GC ran and the report
survived — `reject-in-timer-then-gc` passed 1–8/160 at 16 concurrent `runCode` under CPU load (two reviewers and
here), 0/320 with `--no-maglev --no-turbofan`, 0/320 with the escaping churn. With the escaping churn each of the
four rows: 0 reports in 320 runs (16 concurrent, 8 busy processes, 2026-11-19); the external reviewers saw no slip of
the other three in their 160-run batches. `reject-caught-then-gc` and the workaround test in `parity.test.ts`
(the compat snippet verbatim) pin the workaround. The busy-wait rows of the original repro are not in CI: their
outcome depends on how much the loop allocates per ms (macOS from 3 ms, Linux CI from 4–8 ms).

Probe and baselines: `reference/isolate-host-unhandled-rejection-lost-to-gc/` (`lost.mjs`, README).
2026-12-01 (unit 8c-i, PR #516; linux-x64, Node v24.16.0, isolated-vm 7.0.2; a sandbox's `exec` through the pool, so `--no-minor-gc-task` on in
every run: the flag does not close this loss). Builds: main's guest `0c56bb4d6` (no stream core, no template layer), the core (`2dffbe263`), the core
over the template layer (main `004c01d4a`). Not run outside `exec`; no GC was traced.
- The row `writable-from-web-errors` of `stream-core.test.ts` (a web-stream ceiling thrown in an async function nobody holds): exit 0, empty stderr in
  2 of 4 runs of five files together and 2 of 6 runs of its file alone (4 identified failures; 0 in 12 other runs read). The suite's 13 async
  ceiling cases now hold their promise: 8 of 8 runs green after.
- The suite's 69 programs, 5 concurrent, 40 rounds (600 runs of the 15 ceiling cases): main 0; the core 44 (`duplex-web-bridge` 40 of 40,
  `writable-from-web-errors` 4 of 40); the core and the layer 50 (40, 10 of 40).
- `(async () => { throw new Error('x'); })()` and the same after `await null`, each after N KB of kept-one garbage, N = 0 to 2400 by 12, 5 runs each, 5
  concurrent (2010 runs a build): main 5, all at 1224–1272 KB; the core 8 (156; 1452–1512); the core and the layer 14 (132–156; 1476–1512). So the
  same loss on each, and its place moves with what the guest allocated before the program: the first place is at 130–160 KB of a
  program's allocation with the core and at 1.2 MB without it, so a short program is exposed where it was not (eight ordinary programs at 14 preludes,
  2688 runs: main 0, the core and the layer 19).

2026-12-06, PR #516's final head (8c-i and 9-i, `bf06d9f50`) against main `6b22538ae`, the same probe, `exec` (`lost.mjs`) and `runCode`
(the same programs by `runCode`), one hold each:

| mode | main `exec` | head `exec` | main `runCode` | head `runCode` |
|---|---|---|---|---|
| `form` (600) | 0 | 45 (`duplex-web-bridge` 37, `writable-from-web-errors` 8) | 0 | 0 |
| `sweep` (2010) | 7 (1224–1332 KB) | 8 (132, 144; 1452–1488 KB) | 0 | 0 |
| `ordinary 36` (4032) | 0 | 15 (at 64–128 KB preludes) | 0 | 0 |

2026-12-06, the user rate and the sweep (CI red: `main` run 47642555668, `zlib-scenario.test.ts` step 6, exit 0, empty
stderr; its program rejects in an async IIFE nobody holds). Roughly, measured not pinned (`main` `9dd518c8c`, linux-x64 WSL,
Node v24.16.0, isolated-vm 7.0.2, 5 concurrent, load 8–25; `reference/isolate-host-unhandled-rejection-lost-to-gc/rate.mjs`,
exit 0 with an empty stderr counted): with no prior allocation 0 of 2000 for each shape and lane below. With N KB of escaping
garbage allocated first, N = 0..2400: `async function main() { throw … } main();` `exec` about 1 % (13 of 1020), first at
about 130 KB, all at about 144 KB and 1.4–1.5 MB, there about 16 % (49 of 300); `runCode` 0 (`main()` is the completion
value); with a statement after `main()` `exec` 12 of 1005, `runCode` about 0.7 % (7 of 1005); an async main parsing ~2 MB of
JSON before it throws, and a `Promise.reject` in an EventEmitter `'request'` listener emitted from a timer: 0 of 1005 per lane.
The zlib scenario's `6-ws.js` as written (`rate.mjs … ws`; its crash is rifty's own `NotImplementedError` for
`zlib.createDeflateRaw` thrown in `ws`, rejecting the program's unheld async IIFE: a loud gap exits 0 silently), `exec`: about
5 % (25 of 500, load 18–22; again 21 of 500, load 19–27; one batch 1 of 200). A forced GC (worker `--expose-gc`, a
guest `gc()` after 200 microtasks at the end of each host call; a control run with the chain alone) reds 518 tests
under `packages/isolate-host/tests` (`exit-differential` 486 cells, `parity` 16 rows, `node-file` 9, `sandbox-acceptance` 2,
`fs-io-turn` 1, `zlib-scenario` 2, `node-events-suite` 2; the embedder lane not probed); their own rate unmeasured beyond the
programs above (CI's step 6 is `6-ws.js`). Decided (manager, 2026-12-06): no mass hold; the rows keep the user's shape. A WriteStream `'drain'` missing
under that probe did not reproduce: one forced GC at 7 points around a write over the high-water mark, 20 of 20 runs each,
`fs.WriteStream` and a plain `Writable`, fired every time (the miss read as a 20 ms settle under the probe's per-call GC; not rerun with a longer one). (2026-12-06: `node:zlib` is Node's in the guest, so `ws` no longer throws there; `rate.mjs ws` measures history)

Upstream: https://github.com/laverdet/isolated-vm/issues/589 (filed 2026-11-19 by the manager with the user's consent).
State 2026-12-06: open; one comment (2026-12-02), a local patch of 7.0.2 bounding strong holds with a summary report
past the budget, not a PR; no PR; `main` @ `552b6b3e` (2026-12-05) still `SetWeak()`s the record
(`src/isolate/environment.cc:157`); `df7954f9` (2026-12-04, promise rejection fix, #314/#417/#577) leaves it.

## Decisions

- 2026-11-19, user: «По багу - пока оставляем как есть. В репу либы заведи issue». Declared ceiling, no product
  change. Rejected for now: a fork of isolated-vm with our own prebuilds (new native dependency, native CI and
  publishing for a one-line upstream fix) and a rifty `ivm.NativeModule` with `SetPromiseHooks` (roots every
  promise until the context dies; still our native code per platform). Return condition: an isolated-vm release
  fixing https://github.com/laverdet/isolated-vm/issues/589 (bump the pin, promote the ceiling rows, delete this
  item), or a user decision for the fork.

- 2026-11-25 — user: no upstream PR to isolated-vm for now («…кроме отправления [PR в isolated-vm], а его пока не отправляем»); stays declared ⚠️; the agent tools' `run_node` text and the examples recommend `.catch` (`epics/isolate-host-agent-tools`).

- 2026-12-06 — user (epic `ci-throughput-5x`): split the tests, do not touch isolated-vm (no fork, no upstream PR).
  `async-wasm.test.ts` rows whose subject is the hold, the continuation or the delivery keep their promise; the ceiling
  is pinned once, `isolated-vm-589.test.ts`. The unheld user program is covered by the compat ⚠️ row, this item, the
  corpus `reject-*-then-gc` pins, that pin and the exit differential's `settled:*` cells; `rejection-gc-task.test.ts`
  stays unheld.

- 2026-12-09 — manager (this item's mitigation, isolate host track): keep Node's young generation per isolate
  (16 MiB semi-spaces, heap size as isolated-vm's) as the default; the 256 MiB retire line unchanged; after the cross-review
  only from a limit of 128 (below it the carve ended programs under their limit), what a limit admits there with the user;
  the head's extra worker renewal (~1 per 25–40 heavy runs) accepted, 8 MiB semi-spaces declined (they lose 12 of 51
  reports again). Still nothing to isolated-vm (user, 2026-12-07). What it costs and what is left: Context above, ADR-0557
  Corrections 2026-12-09.

## Question

- Answered 2026-12-06 by the user: the second (Decisions). Asked: 2026-12-06, for the manager/user (epic `ci-throughput-5x`, reruns): keep the flaky rows unheld (they prove the
  program as written, and stay flaky until #589's fix), or let the rows whose subject is the hold or the delivery keep
  their promise in a global (0 of 10 000 lost; Node stays their oracle) and pin the ceiling once, deterministically
  (bare isolated-vm with `--expose-gc` in the test process: 0 of 200 reports, flips with #589's fix). The second
  leaves the unheld program proven only by the compat ⚠️ row, this item and the corpus `reject-*-then-gc` pins.

## Challenge

challenge: 2026-11-19 — finding capture; no premise critic (README §Challenge)
