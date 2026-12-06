---
area: runtime-js
status: draft
title: "`process.nextTick` takes Node's place against promise jobs on the browser hosts and in-process (the isolate's: ADR-0587) — which mechanism, at what cost, and which rows the browser hosts cannot reach"
created: 2026-11-29
why: "Node's stream core (PR #471, wired by streams unit 8c) schedules through `process.nextTick`; rifty runs a tick as one more microtask, so a tick queued inside a promise job, after `await` or in an async iterator runs before later promise jobs where Node runs it once the microtask queue is empty, and a stream beside an `await` shows it (the three review programs below)"
sources: [docs/backlog/runtime-js/reference/next-tick-order/README.md, docs/backlog/toolchain-build/parity-runner-next-tick-after-promise-jobs.md, docs/backlog/runtime-js/late-unhandled-rejection-drain.md, docs/backlog/runtime-js/node-eval-unhandled-rejection-timing.md, docs/backlog/epics/node-streams-as-in-node/map.md, "PR #471 outside review (manager-relayed, 2026-11-29)"]
code: [packages/runtime-js/src/builtins/process.ts, packages/runtime-js/src/ipc/install-process.ts, packages/runtime-js/src/builtins/child_process-exec.ts, packages/isolate-guest/src/guest/tick-loop.ts, packages/isolate-guest/scripts/next-tick-loop.mjs, packages/isolate-host/src/child/main.ts]
---

## Context

### Node's rule (v24.16.0, `lib/internal/process/task_queues.js`, `src/api/callback.cc`)

- R1 — a loop turn's callback (main CJS module, timer, immediate, I/O / fs callback, `beforeExit`)
  returns → `InternalCallbackScope::Close`: ticks queued → `processTicksAndRejections`: every tick
  (incl. ones queued meanwhile), then `runMicrotasks()` (whole queue), repeated while ticks or
  rejections to process remain; no tick → checkpoint first, then the same loop if one was queued.
  Between two timers / two immediates: `runNextTicks()`, the same.
- R2 — a tick queued inside a microtask (promise job, `queueMicrotask`, code after `await`, an
  async iterator step, ES module top level) runs once the microtask queue is empty, then its own
  microtasks.
- R3 — unhandled rejections are processed in that loop, after ticks and microtasks drain, before
  the next turn.
- R4 — a throwing tick goes to `'uncaughtException'`; a handled one makes Node queue
  `setImmediate(noop)` — «If we handled an error, then make sure any ticks get processed by
  ensuring that the next Immediate cycle isn't empty» (`lib/internal/process/execution.js:174-176`): the
  ticks left run at the next scope close, the due timer's or that immediate's (a race: the
  throwing-tick row).
- R5 — `process.exit()` in a tick: nothing more runs (no later tick, promise or timer) but
  `'exit'` listeners.
- R6 — `nextTick` while `process._exiting` (inside an `'exit'` listener) queues nothing (rifty has
  no `_exiting` then; since PR #486 as Node).

### rifty today

`nextTick` (`builtins/process.ts`): an array, drained by one `queueMicrotask` armed by the first
entry (FIFO with promise jobs). `patchPromiseForNextTick` replaces `Promise.prototype.then` so
every then-callback drains pending ticks first; installed by `installNodeRuntime`
(`ipc/install-process.ts`: every Node kernel Worker — Workbench, SDK, in-process `node -e`), by
`installProcessGlobals` (REPL, isolate guest) and by the in-realm `child_process` script path
(`child_process-exec.ts:155`). The parity runner's default mode calls none.

### Program × host (`=` equals Node)

Node: 300/300 alone, 304/304 under load (16 parallel + 8 burners), unless noted; rows 6–8, 18, 19
(round 2): 300/300 twice, at load 10 and 12 — the stress run was not done (the lock was not free
within 15 minutes). rifty: in-process 5 runs per setup, isolate 30, Workbench / SDK 10; round-2 rows:
in-process and isolate carriers 3 runs, isolate probe 5, Workbench / SDK carriers 3–4 runs plus 1
probe run; every rifty cell one line in all its runs unless noted.
Hosts: **D** parity runner default mode (in-process, Node's globals but rifty's `process` and timers
required, no patch); **E** runner `node -e` (in-process kernel Worker, production install); **I**
isolate `runCode` / sandbox `exec`; **W** Workbench (COI; the node-file carrier spawns `node main.js`
from a `node` runner, so a `child_process.spawn` child — the probe from the shell gave the same
stdout; round 2: rows 6, 18, 19, 1–3 runs; row 18's witness differs by path, see there); **S** SDK
(no-COI). `w=` is `witness.txt` after the run (rows that write it; Node `before`).

| # | program | Node | D | E | I | W | S |
|---|---|---|---|---|---|---|---|
| 1 | top level: `nextTick(t); then(p)` | `t,p` | = | = | = | = | = |
| 2 | top level: `then(p); queueMicrotask(q); nextTick(t)` | `t,p,q` | `p,q,t` | = | = | = | = |
| 3 | top level: `queueMicrotask(q); (async () => { await null; a })(); nextTick(t)` | `t,q,a` | `q,a,t` | same | = | `q,a,t` | same |
| 4 | in a tick: tick + promise | `t1,t2,p` | = | = | = | = | = |
| 5 | in a promise job: tick + 2-link chain | `p1,p2,p3,t` | `p1,t,p2,p3` | same | = | `p1,t,p2,p3` | same |
| 6 | in a promise job: a then queued, then a tick | `p1,p2,t` | = | `p1,t,p2` | = | as E | as E |
| 7 | `finally` callback queues a tick; a 3-link chain beside | `f,p1,p2,p3,after,t` | `f,p1,t,p2,p3,after` | `f,t,p1,p2,p3,after` | = | as E | as E |
| 8 | a thenable's `then` queues a tick; a 3-link chain beside | `then,p1,a,p2,p3,t` | `then,p1,t,a,p2,p3` | `then,t,p1,a,p2,p3` | = | as E | as E |
| 9 | in `queueMicrotask`: tick + nested | `q1,q2,q3,t` | `q1,t,q2,q3` | same | = | `q1,t,q2,q3` | same |
| 10 | after `await`: tick + 2 awaits | `a1,a2,a3,t` | `a1,t,a2,a3` | same | = | `a1,t,a2,a3` | same |
| 11 | async generator `for await` body: tick + promise | `ita,pa,itb,pb,end,ticka,tickb` | `ita,ticka,pa,itb,tickb,pb,end` | same | = | `ita,ticka,pa,itb,tickb,pb,end` | same |
| 12 | two timers, each tick + promise | `A,tA,pA,B,tB,pB` | = | = | = | = | = |
| 13 | two immediates, each promise + tick | `A,tA,pA,B,tB,pB` | `A,pA,tA,B,pB,tB` | = | = | = | = |
| 14 | `fs.stat` callback: promise + tick | `cb,t,p` | `cb,p,t` | = | = | = | = |
| 15 | `fs.promises.stat` continuation: tick + promise | `cb,p,t` | `cb,t,p` | same | = | `cb,t,p` | same |
| 16 | nested tick → job → tick → job | `t1,p0,p1,p1b,t2,p2` | `t1,p0,p1,t2,p1b,p2` | same | = | `t1,p0,p1,t2,p1b,p2` | same |
| 17 | `nextTick(fn, 'x', 2, undefined)` | `3:x/2/:true` | = | = | = | = | = |
| 18 | `exit(0)` in a tick; a later tick, a promise queued before (each appends to `w`) | `t1,exit` w=`before` | — (harness: no exit) | race (declared): `t1,exit,p`, writes `before,p` 100/100 (load 15–35); the promise runs µs after `exit()`, the teardown's cut-off a round trip later, so not guaranteed | `runCode` = (output after the status dropped); `exec` `t1,exit` w=`before,p` | race (declared, as E): `t1,exit,p` every run so far; w=`before` as a spawn child (carrier, 5/5 probe), `before,p` from the shell (3/3) | `t1,exit,p` w=`before,p` |
| 19 | a tick queued in an `'exit'` listener; it stats `.` | `exit`, exit 0 | — | = since PR #486 (the tick is refused, `_exiting`; ×20); before: race, cut off after its log `exit,tick-in-exit` 95, before it 4, not at all 1, of 100 | = since PR #486; before: `exit,tick-in-exit,stat-ok` | = since PR #486 (×20); before: race, `exit,tick-in-exit` | = since PR #486 (`exited`, exit 0); before: `exit`, `status: failed`, `exitCode: null`, `worker: replaced`, `WORKER_CRASHED` … `ENOENT` … `stat '.'` |
| 20 | ESM top level | `p,t` | — | — | ESM loud throw (ADR-0568) | `t,p` | `t,p` |
| 21 | review: 12 awaits beside `Readable.from([1,2]).map(f).toArray()` | `c0,c1,m1,c2,…,c11,m2,done1,2` | `c0,c1,c2,c3,m1,c4,…,c7,m2,c8,…,c11,done1,2` | same | = | `c0,c1,c2,c3,m1,c4,…,c7,m2,c8,…,c11,done1,2` | same |
| 22 | review: 12 awaits beside `stream/promises.pipeline` | `got,c0,…,c11,done` | `c0,c1,got,c2,…,c5,done,c6,…` | same as D | = | `…,c4,done,c5,…` | as W |
| 23 | review: ticks in a `for await` body over `Readable.from` | `ita,paA,itb,pbA,tickaA,tickbA,end` | `ita,tickaA,paA,itb,tickbA,pbA,end` | same | = | `ita,tickaA,paA,itb,tickbA,pbA,end` | same |
| 24 | rows 1, 5, 10, 12 in a `worker_threads` Worker | Node's 4 lines | — | — | no Worker | rows 5, 10 as above, 1, 12 = | loud throw |
| 25 | the same 4 rows, each in a child process (a grandchild on W) | Node's 4 lines | — | — | no children | as Worker | loud throw |
| — | unhandled rejection (handled), handler queues tick + promise; an immediate | `t,p,ur:x,tu,pu,imm` | — | race | `t,p,ur:x,tu,pu,imm` (Node's line) | `t,p,imm,ur:x,tu,pu` | same |
| — | `beforeExit`: tick + promise | `be,tb,pb` | `""` | `""` | `""` | `""` | `""` |
| — | throwing tick (handled), then tick, promise, timer | race: `t1,ue:boom,t2,p,timer` 258/300 alone, 242/304 load; else `…,timer,t2,p` | Node's majority line | same | same | same | same |
| — | a timer throws (handled); the handler queues tick + promise; a second timer | race: `A,ue,B,t-ue,p-ue` 288/300 (load 10), 292/300 (load 12), else `A,ue,t-ue,p-ue,B` | not run | not run | Node's minority line, 5/5 | not run | Node's minority line (probe, 1 run) |

Row 18 also had a 0 ms timer at first: E ran it after `exit()` in 4 of 8 runs (load 20–29), the
isolate `exec` 5/5; dropped from the program so the pin holds. Row 19: on S the tick is visible
only through what it breaks — its output is dropped; an uncaught throw in it (a plain `throw`, or a
relative fs path, which throws there; an absolute one resolves) fails the command without an exit
code, the crash text in the completion's `error`, 5/5 each; why is not established
(`distribution/no-coi-exit-listener-tick-crash`: ordinary guest code ends a command without an exit
code, worse than an order difference). On E and W the late tick is cut off about 1 ms in, silently:
the stat in a `try/catch` prints neither `stat-ok` nor `ERR` (E 5/5, W 5/5; review 11/11, 3/3); a
0 ms spin then a log keeps the log, 1 ms or 20 ms loses it (E 5/5, W 5/5 each); a plain `throw` in
it exits 0 on E (5/5), on W exits 0 3–4 of 5 and surfaces as `Uncaught Error`, exit 1, 1–2 of 5
(`runtime-js/node-eval-work-queued-at-exit-runs`); whether the Worker is terminated or only its output
dropped is not established. Its earlier
version appended to `w` instead of the stat: under E that write landed 3 of 8 (load 9–16). Rows print at `'exit'` (one buffer) except 18 and 19, which print each
value at once (18 also writes `w`): a buffered row sees nothing that runs after its `'exit'` print, which is
safe only where the process ends naturally with the loop drained — every other row (no `exit()`, no
uncaught error, no `'exit'` listener queueing work).

Column I is the isolate since ADR-0587 (2026-12-06, this item's isolate half: Node's loop over asynchronous host
re-entry; `isolate-host/tests/next-tick-order.test.ts`, every row beside live Node, `runCode` and `exec`); before it,
I was E's line in every row but 22 (`exec` `…,c4,done,c5,…`).

Order rows (1–25, Worker and child counted apart; row 18 on E and W is a declared race, counted as
differing), equal to Node of those each host runs: D 5 of 20,
E 8 of 22, I 21 of 22 (8 before ADR-0587), W 8 of 25, S 8 of 23 (row 19 since PR #486; 7 each before).
Differences by kind (the isolate: only row 18's `exec` write, kind 3):

1. a tick queued inside a microtask runs before the microtask queue is empty (R2) — promise job,
   `finally`, a thenable's `then`, `queueMicrotask`, after `await`, async iterator,
   `fs.promises`, nesting, ESM top level, Node's own and rifty's streams:
   - D: at the drain microtask's FIFO place — after microtasks queued before the tick, before later
     ones (so row 6 equals Node there);
   - E, W, S (the `then` patch; I before ADR-0587): also at the start of the next then-callback to run, even one
     queued before the tick (rows 6–8), so these hosts differ where D does not (row 6);
2. R1 broken: a tick after a microtask queued earlier in the same callback runs after it — on the
   patched hosts when that microtask is not a then-callback (`queueMicrotask`, an `await`
   continuation: row 3; likely part of the review rows), on D for every kind (no patch: rows 2, 13,
   14; the D side is `toolchain-build/parity-runner-next-tick-after-promise-jobs`);
3. `exit()` and `'exit'`: work queued before `exit()` still runs (row 18, E, I `exec`, W, S:
   `runtime-js/node-eval-work-queued-at-exit-runs`), a tick queued in an `'exit'` listener runs
   (row 19, R6 — since PR #486 it is not queued on any host, as in Node: `nextTick` reads `_exiting`;
   E ×20, I, W and S rows pinned `node`; what is left on S: `distribution/no-coi-exit-listener-tick-crash`);
   files such late work writes, and writes Node itself makes from work an `'exit'` listener queues,
   are lost as a W spawn child (a later shell read too); from the W shell row 18's write lands 3/3,
   those from work an `'exit'` listener queues 2 of 3 (`runtime-js/kernel-child-exit-writes-data-loss`),
   and the SDK drops a promise job queued in an `'exit'` listener, its output and its writes
   (`distribution/no-coi-exit-microtask-dropped`) — data loss, not order.

Not this item's (rows marked —): the rejection against a queued callback is
`runtime-js/late-unhandled-rejection-drain` (browser hosts) and
`runtime-js/node-eval-unhandled-rejection-timing` (isolate, `node -e`; E races: Node's order 10/10
once, the immediate first 5/5 another time); `beforeExit` is never emitted
(`runtime-js/process-before-exit-event`); the two handled-throw rows are Node races (declared, not
pinned). Without listeners (isolate `runCode` / `exec` 5/5, S probe 1 run, Node 20/20; W not run): a fatal tick
after a queued `then` — Node exit 1 without it, rifty prints `then-ran` first (S: status `null`)
(`runtime-js/sync-fatal-queued-microtasks`); an unhandled rejection beside an immediate and a
timer — Node exit 1 before either, rifty runs both, exit 1; the isolate since ADR-0587 `exec` Node's, `runCode`
the timer only (`runtime-js/node-eval-unhandled-rejection-timing`).

### Who observes it today

- code that awaits (or chains promises) beside a stream: the three review rows ran on today's
  hand-written streams (`packages/io/src/streams`, the core is unwired) and differ (`m1`, `got`,
  `done` land links earlier or later than in Node). Those streams schedule with `queueMicrotask`
  (10 sites), promise reactions and async functions, and `process.nextTick` only for Writable
  callbacks (`writable.ts:130`): a `nextTick` fix alone moves only the last; Node's core (8c) schedules through
  `nextTick`, so after 8c every stream step follows this item;
- `async` code, `for await` loops and `.then` chains that call `process.nextTick` (directly or
  through a library: event emitters deferring an `'error'`, `queue-microtask`/`setImmediate`
  shims, test runners) and log or branch on what ran first;
- code mixing `queueMicrotask` or an `await` continuation with a `nextTick` in one callback;
- `node:events` with `captureRejections`: an async listener's rejection reaches `'error'` through a
  `nextTick` its promise job queues (Node's `addCatch`): rifty `tick error:r m0 m1 m2 m3`, Node
  `tick m0 m1 m2 m3 error:r` (unit E row `DECLARED_ROWS['capture-rejection-order']`, PR #482);
- ES module entries (`process.nextTick` at top level runs before the module's promise jobs);
- code that inspects `Promise.prototype.then` (its name, `toString`, own `prototype`, `new`,
  stack frames) or replaces `globalThis.queueMicrotask`;
- code that calls `process.exit()` with work queued, or queues a tick in an `'exit'` listener
  (rows 18–19: it runs and prints, cut off after about 1 ms on E and W; on S a tick from an `'exit'`
  listener prints nothing and fails the command when it throws). Row 18's late write lands on E, I, S and from the W shell, not as a W
  spawn child; writes of work an `'exit'` listener queues: below and in the three items named there.
Unaffected: a tick against the then-callbacks of the same timer, immediate, fs callback or CJS main
(a `queueMicrotask` or an `await` there differs: row 3), ticks queued from ticks, and anything that
only awaits the tick's effect without comparing order.

### Why, per host

- rifty's tick is a microtask: there is nothing after "the queue is empty" in the realm. The `then`
  patch moves ticks ahead of then-callbacks only: it fixes R1 when the tick comes after a promise in
  the same callback (rows 2, 13, 14, D against the rest) and sees no `queueMicrotask`, native `await`, async iterator
  step or host promise reaction. It runs ticks *earlier*, never later, so it cannot give R2 — and
  it runs them ahead of a then-callback queued before the tick (rows 6–8).
- In-process (a Node host realm): the host's own `process.nextTick` is R1+R2 exactly; rifty does
  not use it.
- Isolate (before ADR-0587): isolated-vm 7.0.2 runs a full checkpoint when each host→isolate call returns; a nested
  call does not checkpoint; no microtask hook in its API (reference README). The host drives every
  turn, so "after the checkpoint" is the moment the host's call returns — what ADR-0587 builds on.
- Workbench / SDK (Chromium realms down to 108): the checkpoint is the browser's. HTML's microtask
  checkpoint runs no page code after the queue empties (it then queues the rejection notification
  as a task); what runs next is the browser's task selection. Measured: Chromium 108 and 148 only.

### `Promise` as a guest sees it

With the patch (E, W, S; not D; I before ADR-0587, `Promise` there Node's since: rows `promise-surface`, `then-surface`): `Promise.prototype.then.name` `''` (Node `then`), its source
not `[native code]`, an extra `wrapF` frame in a then-callback's stack (`cbFrame>wrapF`). Length 2,
descriptor, `Symbol.species` subclassing and the receiver `TypeError` are Node's; the patched
`then` has an own `prototype` and `new then()` throws `TypeError: Method Promise.prototype.then
called on incompatible receiver [object Object]` (Node: `then is not a constructor`). A guest replacing
`globalThis.queueMicrotask` sees rifty's nextTick call it (E, W, S: `guest-qm,t,p`; I = Node: the
bundle binds its own). A guest replacing `globalThis.Promise` breaks the run after main on E
(`node-program-lifecycle.ts:109`, exit 1, no stdout) and W, and every later command of an SDK
sandbox — `runtime-js/post-guest-paths-use-replaceable-intrinsics`.

### Node's stream core over rifty's bindings (PR #471, in-process, 2026-11-29)

Rows 21–23 above ran on the hand-written streams. The core (8a, unwired) on the hosts' process setup
(`installProcessGlobals`), program `tests/integration/node-streams-differential/programs/t1-tick-order.cjs`
(live Node 300/300 each), pinned to this item in `tests/integration/node-streams-differential.test.ts`:

| row | Node (and the core on Node's bindings) | the core on rifty's bindings |
|---|---|---|
| 12 awaits beside `Readable.map().toArray()` | `c0,c1,m1,c2,…,c10,c11,m2,done1,2` | `c0,c1,m1,c2,…,c10,m2,c11,done1,2` |
| 12 awaits beside `stream/promises.pipeline` | `got x,c0,…,c11,done` | `c0,got x,c1,c2,c3,done,c4,…,c11` |
| ticks and promise jobs in a `for await` body | `ita,pAa,itb,pAb,tickAa,tickAb,loop end` | `ita,tickAa,pAa,itb,tickAb,pAb,loop end` |
| a tick from a microtask, beside a promise job and a stream end | `m,p,tick,end` | `m,tick,end,p` |
| main module: tick, `finish`, promise | `got y,tick,finish,promise` | = |

In the isolate (PR #516, 2026-12-06, `isolate-host/tests/stream-core.test.ts`, each beside live Node with
`fixtures/rifty-ticks.cjs`), the same, but `exec`'s pipeline row: `c0,got x,c1,c2,done,c3,…`, a job earlier, as row
22's. Loading the main module (`module-loader/loader.ts`), the guest's own promise callbacks go through rifty's
`then` and drain the ticks too: `loadAsyncResolved`, an `async` function, returns a promise (its adoption calls
`then`), and `loaded.finally(keepaliveUnref)`. Measured (PR #516 round 9): the adoption's callback alone on the
unpatched `then` gives `c3,done` (`reference/next-tick-order/exec-entry-adoption.mjs`); with the adoption gone
(`return await`), the `finally` alone still gives `c2,done`; both gone, `c3,done`. From a timer: `c3,done`.

### Isolate half (ADR-0587, 2026-12-06)

Shipped: B's isolate half over **asynchronous** re-entry (Decisions, 2026-12-06). The guest bundle alone
(`isolate-guest/scripts/next-tick-loop.mjs`): no microtask drain, no `then` patch, `runNodeCallback` a
callback scope; the host re-enters by `Reference.apply` when a tick was queued outside every scope
(`ticksQueued`), then delivers the rejections reported meanwhile (README §Turns). Other bundles: unchanged.

Step 0 — the risk of synchronous re-entry (`reference/next-tick-order/spin-hold-probe.mts`, load 14–28, same
for `runCode` and `exec`; spinner deadline 2 s, two neighbours on its worker, `setTimeout(log, 300)`, 10 s):

| variant | `await null; nextTick(() => { for (;;); })` | a tick re-queuing itself from a promise job / after `await` | at top level or in a timer |
|---|---|---|---|
| main | spinner `timeout` | spinner `memory` 1.5–1.8 s; neighbours 0.6–0.8 s / 2.7–3.0 s | same |
| 1. `applySync` (≈ 2.5–4.5 µs per re-entry: 1e4 awaits on ticks 42–74 ms) | spinner `timeout`; **both neighbours lost** (`timeout` at their own 10.2 / 12.3 s, empty stdout), the worker killed; the next call 13.1 s | neighbours delayed to 3.1–5.0 s (the heap limit ends the spinner) | no hold |
| 2. `applySync` bounded by the remaining deadline | neighbour 1 at ≈ 2.5 s; a neighbour whose deadline precedes the spinner's lost; the deadline must enter the worker protocol | — | — |
| 3. `apply` (shipped; ≈ 40–70 µs per re-entry) | neighbours as main (0.86–0.98 s) | as main | as main |

Kept as measured alternatives (return condition in Decisions). The shipped mechanism's rows:
`isolate-host/tests/pool-faults.test.ts` «a spinning tick on a shared worker» (top level, timer, promise job,
after `await`, an endless tick from a promise job, growing at top level and in a promise job: the culprit ends
alone, both neighbours' results exact).

Flipped to Node (pins removed): the table's column I (`next-tick-order.test.ts`, plus R3–R6 rows through a
timer and an fs callback, and the PR #516 domain programs of the old oracle); `stream-core.test.ts` t1's 4 rows,
`absorbed-drafts` `duplex-from-source-ownership`, the 5 «hangs of the tick order» (now Node's lines, `ENTRY_DRAIN`
gone); `streams-before-exit` 118 programs; `fs-streams` lifecycle 12 cells (6 hangs); `fs-stream-midway` 110
cells; `exit-differential` `stream:cleared:iterating/{pushEnd,resumePushEnd} [e]`; `node:events`
`capture-rejection-order` (browser hosts only now). `rifty-ticks.cjs` moved to `reference/next-tick-order/`
(it models the browser hosts' order still). Left: row 18's `exec` write (`before,p`), V8's checkpoint after
`exit()` — `runtime-js/node-eval-work-queued-at-exit-runs`.

Found on the way: an fs callback is delivered from a promise job (`fs-callback.ts` `deliver`), so before
`runNodeCallback` became a scope its ticks waited for the whole checkpoint (`cb,p,tick`; Node `cb,tick,p`):
row 14 and `destroyedInFlight` caught it.

Found by the outside review (PR #585, 2026-12-06; rows in `next-tick-order.test.ts`):
- async `crypto` completions (`randomBytes`, `randomFill`, `randomInt`) went through io's `deferPool`, no scope
  (`cb,q,t`; Node and main `cb,t,q`): the guest bundle makes every pool and task completion a scope
  (`deferral.ts`), the class's chokepoint (dropping it reds the 4 crypto rows; no other guest-reachable site
  delivers user code: `fs.read(0)` already through `runNodeCallback`, stdin, `child_process`, `worker_threads`
  loud). Two completions one call queued share one checkpoint (`runtime-js/pool-completions-share-a-checkpoint`).
- a heard throw from a tick with a `setImmediate` queued: Node `ue:a,ue:b,imm,t3,p` 30/30, the isolate
  `…,t3,p,imm` (main too): `runtime-js/sync-fatal-queued-microtasks`.
- a rejection handled later in Node's tick loop, after a re-entry, is reported, exit 1, where main was Node's:
  RED, to the user (`distribution/isolate-host-rejection-handled-across-host-calls`).
- rejections reported together now run every listener before their microtasks, as Node (was one per task:
  this head closes `distribution/isolate-host-rejections-delivered-one-per-task`; the item stays until it merges).

**Hold (the review's finding; decision pending with the user):** Node's order over host re-entry, asynchronous or
synchronous alike (each host call is its own isolated-vm task), breaks a rejection handled later in Node's tick loop:
ordinary shapes reach it (`const a = read(), b = fail(); await a; try { await b } catch {}`). Return condition:
isolated-vm keeps rejection records across tasks (`distribution/isolate-host-rejection-handled-across-host-calls`).

Cost (2026-12-06, linux-x64 WSL, 20 cores, quiet: load 0.8–1.7, under `/tmp/rifty-heavy.lock`; approximate, watched,
not pinned):
- 1e4 awaits on a tick (`programs/bench.cjs`, `exec`, 4–5 runs): Node ≈ 11 ms, main ≈ 11 ms, head ≈ 540–565 ms — about
  55 µs per re-entry, paid only by a tick queued inside a promise job (or after `await`, in `queueMicrotask`, an async
  iterator step) that the host re-enters for; ticks queued in a callback (main module, timer, immediate, fs callback)
  drain in the same call. 1e5 ticks at once ≈ 13–15 ms and 1e5 bare awaits ≈ 6–9 ms, as main.
- Real programs, `exec` wall time, median of 5 (`reference/next-tick-order/carrier-cost.mts`), main → head: the 10 `c-*`
  carriers 582–3304 → 585–3471 ms (each within −7…+10 %); `zlib-scenario` steps (pdfkit to a file among them; each ends
  at the zlib ceiling) 56–1547 → 56–1552 ms; exceljs `xlsx-write` 1559 → 1360, `stream-write` (zlib ceiling) 1016 → 1148,
  `csv-write` 1112 → 930, `main-load` 1349 → 1445 ms. None near 2×: noise of the same order as the differences.
- `guest.js` 7 750 554 → 7 752 467 B; `limits.test.ts` floors hold as on main (`runCode` at 10 MiB and `exec` at 11–13
  10/10 each, 9 refused, both builds).

## Candidates

**A — keep today's.** Kind-1 rows stay different on every host; the stream core (8c) and every
await-beside-stream program inherit them; the patch stays guest-visible.

**B — Node's loop over rifty's own turns, the post-checkpoint step per host.** A callback scope
around every turn rifty owns (not an ES module main: its evaluation is a promise job): at its
return, ticks drain synchronously before its microtasks (R1); a tick queued with no scope open
waits for the checkpoint (R2), then drains from:
- in-process: the host's `process.nextTick` (Node's own R1+R2; not prototyped — the oracle is it);
- isolate: the host re-entering after its call returns until no tick is left; deliveries
  serialized behind that loop (a per-isolate FIFO: mechanism sweep first). Emulated on bare
  isolated-vm (`proto/isolate-reentry.cjs`): `top-then-first`, `in-promise-job`, `after-await`,
  `nested` Node's. One call per re-entry; the 1e4 await-on-tick loop (today 10–15 ms in the
  isolate, Node 11) gains about the bare re-entry total: `applySync` 16–32 ms (≈ 1.6–3.2 µs per
  re-entry), `apply` 0.56–1.42 s (≈ 56–142 µs), load 3.5–14 (review: 16.4 / 559 ms quieter, 18.3 /
  940 ms at load 10). `applySync` holds the pool worker's event loop while the guest's ticks run:
  a deadline's cancel (`pool.ts` `#cancel` → the worker's stdin `'data'` → `cancel()` →
  `isolate.dispose()`, `child/main.ts`) and every other isolate's deliveries in that worker
  wait behind it; a spinning tick (`await null; process.nextTick(() => { for (;;); })`) then ends
  only by `applySync`'s own timeout or the pool killing the worker: 1 s after the stuck call's
  deadline (`STUCK_GRACE_MS`, `protocol.ts:73`) `retireStuck` marks it retiring (`pool.ts` `checkLeft`,
  `retireStuck`), and `settleWorker` kills it once every call on it has settled — each other isolate's
  call in that worker, blocked behind the hold, ends at its own deadline, then all of them die.
  Today guest timers enter by async `apply` (`child/main.ts` bridge `fire`) and that loop stays free.
  **Done, asynchronous (ADR-0587, 2026-12-06):** §Isolate half below.
- Workbench / SDK: `scheduler.postTask({ priority: 'user-blocking' })` — Chromium ran it before a
  due timer, a port message posted before and a message from the page queued before (6/6, 108 and
  148; a 100 000-hop chain let none of them in: `postTask-starve-probe.mjs`), 4–11 µs per hop. Emulated in guest code
  (`proto/`): Node's on W and S (5/5 each) for the 13 rows it covers — top level ×2, in a tick, in a
  promise job, `queueMicrotask`, after `await`, async iterator, timers, immediates, `fs.stat`,
  `fs.promises`, nested, arguments (rows 6–8 not emulated); 1e4 awaits on ticks 25–34 ms (today
  5–10, Node 11: ≈ 1.7–2.9 µs per tick batch queued in a microtask), 1e5 ticks
  and bare awaits not slower; 711 B minified as guest code. Not covered by the emulation: the
  stream rows (rifty's internal `nextTick`), ESM, Worker / child, `exit()`; and it ran beside the
  `then` patch. Its gate (a rifty turn drains waiting ticks first) is wrong when it fires: those
  ticks' microtasks then run after the turn's callback (`proto/gate-lose.cjs proto/gate-prog.cjs` under Node: `t,imm,tp` 3/3, Node `t,tp,imm`), so a
  turn that finds ticks waiting must hop instead (not designed).
The `then` patch goes (−289 B), at its three install sites: `Promise` as Node's (not verified).
Carries: a scope at every turn entry rifty owns (timers, immediates, fs completions, IPC/messages,
CJS main, `beforeExit`, callbacks the stream bindings deliver), one post-checkpoint scheduler per
host. Rows left on the browser hosts:
- a callback entered by a browser task rifty does not wrap gets R2 instead of R1 (`then(p);
  nextTick(t)` there → `p,t`); which guest entries are such turns is not swept;
- the post-checkpoint step stands on Chromium's priority policy, not on a spec guarantee (measured
  108 and 148 only; Firefox 150 has `scheduler.postTask` (review), the Firefox tier floor 114/115
  (ADR-0469) and WebKit are not probed — a fallback may be needed there);
- R3 against an earlier-queued task: the only signal is the `unhandledrejection` task. Turns rifty
  owns can be fenced behind it — one at a time behind a `MessageChannel` hop, Chromium ran it first
  (`reference/next-tick-order/rejection-fence-probe.mjs` `mainReject`, `immSerial` 5/5 on 108 and
  148; that is `late-unhandled-rejection-drain`'s «Rejection fence»); a foreign message queued
  during the turn ran before it 1/5 on 148 (`mainRejectBusy`).

**C — keep a microtask drain, make it later (re-queue it N times, or until no patched `then` /
`queueMicrotask` ran).** Rejected: native `await` and async iterator steps are invisible to it, so
the place is approximate by construction (AGENTS §Fidelity).

## Decisions

- 2026-11-29 — manager (not the user): until the user answers the owner questions below, A stands
  as the declared state — the rows stay pinned (carriers below), compat ⚠️ (`process.md` row
  «`process.nextTick` order against promise jobs»); streams unit 8c is not blocked on this item:
  its stream rows are pinned to this owner (PR #471's differential does the same in-process).
- 2026-11-29 — manager's caution: switching only the parity runner / in-process side to the host's
  `nextTick` would make the runner agree with Node while the product hosts do not — not ahead of
  the hosts.
- 2026-11-29 — the user (manager thread 846de647, recorded by the manager): «ок» on the manager's
  «Рекомендую пока первый вариант и вернуться к вопросу с данными. Когда ядро потоков будет
  подключено, приёмочные программы и офисные библиотеки покажут, задевает ли это реальный код.
  Если задевает — чинить сначала isolate.», where the first variant was «Оставить как есть,
  объявить и закрепить тестами. Ничего не стоит. Ядро потоков подключается на этом порядке,
  зависящие от порядка программы ведут себя иначе, чем в Node.»
  The manager's reading, not the user's words:
  - candidate A stands until the question returns to the user with data and the user chooses
    again; it does not lapse when unit 8c merges — wiring 8c is when the data starts to exist.
    This replaces the condition of the first entry above («until the user answers the owner
    questions below»);
  - question 3 below is thereby answered «8c's stream rows pinned to this item meanwhile»;
    questions 1 and 2 are deferred, not asked now: first what the goal's carrier programs (the
    `c-*` programs of `node-streams-as-in-node`, as far as they run once the core is wired — two
    of them wait for the fs-stream units) and the office libraries show; if real code observes
    the difference, the isolate (question 1) first;
  - whoever closes unit 8c (`runtime-js/stream-core-node-sources`) owes the user that data.
    (2026-12-01, the manager: 8c is split by host — 8c-i (PR #516),
    owes it for the isolate and the office libraries; 8c-b for the browser hosts.)
  What was before the user when they answered (the manager's messages in that thread): rows equal
  to Node per host as the table stood at the question — isolate 8/18, Workbench 8/21, SDK 8/19;
  the table above is the later one (7 of 22, 7 of 25, 7 of 23: the review's rounds added rows and
  corrected the two exit rows, 18–19), and those totals were not put before the user; two kinds of
  code that observe the difference — code that awaits beside a stream, and code that mixes
  `nextTick` and `await`; both isolate variants with their costs — as corrected in later messages before the
  answer: synchronous re-entry lets a spinning tick block the pool's cancel for that run and for
  the worker's other isolates, the way out being to kill the worker (stated as read from the code,
  not probed), and asynchronous re-entry adds 0.56–1.42 s on the 1e4 loop; the browser variant's
  reliance on Chromium's task priority (measured on 108 and 148 only), its unfinished design and
  «two caveats that stay in any case», unnamed there. The three exit-time findings this work
  filed (`distribution/no-coi-exit-listener-tick-crash`,
  `runtime-js/kernel-child-exit-writes-data-loss`, `distribution/no-coi-exit-microtask-dropped`)
  were reported to the user in the same thread as separate defects; they are not part of this
  question or this answer.
- 2026-12-06 — manager (not the user; the user may overturn): the isolate takes **asynchronous**
  re-entry. The goal's entry of 2026-12-05 (`epics/node-streams-as-in-node/goal.md` §Decisions) named
  the synchronous variant, starting with a check of its risk; the check (§Isolate half, step 0) found a
  spinning tick losing the calls of other sandboxes on its worker, so the manager took the
  asynchronous one: a guest must not stall or lose its neighbours (the embedder's guarantee); the
  price of a call has no budget yet and is optimised separately. Variants 1 (synchronous) and 2
  (synchronous, bounded by the deadline) stay below as measured alternatives; their return
  condition: the slowdown hurts real programs and an embedder accepts the hold (or runs one isolate
  per worker). Shipped: ADR-0587.

## Question

B is the only candidate that reaches the kind-1 and kind-2 rows (in-process and isolate as measured;
the browser half needs a gate that hops, not designed); its per-host halves differ in mechanism and cost.
Owner-level choices before a `ready` contract (owner: user, each). **1 and 2 are deferred, not
pending now** (Decisions, the user's answer of 2026-11-29): they return to the user with what the
goal's carrier programs and the office libraries show once the core is wired.
1. ~~isolate~~ — answered for the isolate (Decisions, 2026-12-06, after the goal's 2026-12-05 entry):
   asynchronous, ADR-0587. As put: synchronous re-entry (adds ≈ 16–32 ms to the 1e4 await-on-tick loop; holds the
   pool worker's event loop while the guest's ticks run, so a spinning tick blocks its own deadline
   cancel and every other isolate in that worker; the pool kills the worker 1 s after that deadline
   once the blocked calls reach theirs) or asynchronous (no hold; adds ≈ 0.56–1.42 s to that loop, ≈ 50–130× Node's 11 ms; a
   stream not measured)?
2. browser hosts: is Node's order there worth ≈ 1.7–2.9 µs per tick batch queued in a microtask
   (1e4 await-on-tick 25–34 ms vs 5–10), with these residuals as compat ⚠️ — a guest turn the browser
   enters directly (to be listed by a sweep first); the reliance on Chromium's task priority (a
   fallback may be needed on Firefox 114/115 and WebKit, not probed); R3 against a foreign message
   queued during the turn (rifty's own turns can be fenced: `late-unhandled-rejection-drain`); and a
   gate that hops when a turn finds ticks waiting (not designed)?
3. order against streams unit 8c: B before 8c, or 8c's stream rows pinned to this item meanwhile? — answered 2026-11-29 by the user's «ок»
   as the manager reads it (Decisions): pinned meanwhile.

Not verified: B in product code in-process and on the browser hosts (the isolate's: ADR-0587, verified
there with the host's real bridge, R3–R6, streams and `Promise`); whether E's and W's cut-off late tick is the Worker
terminated or only its output dropped; an absolute-path write in the late SDK tick; Chromium 108 for
the exit rows; the SDK crash's and the Workbench lost writes' causes (their own items); stream programs under B
off the isolate; `Promise` with the patch removed off the isolate; Chromium other than 108 /
148, Firefox, WebKit; the REPL (`riftyProcess`); which guest entries are foreign turns.

## Carriers (pinned today, owner this item)

Declared races (exactly the observed outcomes accepted, anything else red): row 18 under `node -e`
(parity) and on the COI Workbench (node-file `raceStdout`) — a promise job queued before `exit()`,
which `_exiting` does not refuse (`runtime-js/node-eval-work-queued-at-exit-runs`). The isolate
(`runCode`, `exec`: rows 18–19 50/50 each at load ~30; one thread, and isolated-vm drains the whole
checkpoint before the host reads the result) and the SDK (nothing terminates its realm per command)
stay pinned. Row 19 was a race on E and W until PR #486; the tick is refused now, pinned `node`
on every host (E and W ×20).

- in-process: `tools/node-parity-runner/cases/process/next-tick-order.test.ts` (D and E);
- isolate: none — Node's on every row since ADR-0587 (`packages/isolate-host/tests/next-tick-order.test.ts`,
  `runCode`, `exec`; row 18's `exec` write is `runtime-js/node-eval-work-queued-at-exit-runs`'s pin);
- Workbench / SDK: node-file rows `next-tick-*` (`tests/browser-unit/fixtures/next-tick-order-programs.ts`,
  pins in `node-file-pins.json`; Worker / child rows COI only).

Each prints Node's line beside rifty's; a row that becomes Node's turns red until its pin is `node`,
and so does a live Node that no longer prints the recorded line (parity and isolate compare the
fixture's `node`; the node-file rows carry it as `nodeStdout`). Row 18 reads `witness.txt` back
after the run (node-file oracle and both browser hosts, isolate `exec`); under `node -e` the
harness's VFS audit pins the guest's writes. The general gap — other pinned node-file rows do not
check Node's side — is `toolchain-build/node-file-pinned-rows-unchecked-node-side`.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)

Owed at 8c-i's close (Decisions, 2026-11-29), measured 2026-12-01 (PR #516). Live Node run with rifty's ticks
(`isolate-host/tests/fixtures/rifty-ticks.cjs`) against live Node, 3 runs each: the goal's 10 carrier programs and the office
programs the repository holds (exceljs 7, pptxgenjs 3, docx 2, pdf-lib, pdfkit) give the same exit, stdout, stderr and files:
none observes the order (`runtime-js/reference/stream-core-isolate/tick-libraries.mts`; a pdf's bytes are not compared,
pdfkit's streams are). In the isolate, what runs there today (the library tests) equals Node. What does observe it there:
118 of 2629 generated programs (`isolate-host/tests/streams-before-exit-ticks.json`), each exactly what Node gives with
rifty's ticks — an async iterator beside `'data'`/`'readable'` listeners or left by `break`, and a listener attached after
`it.return()` that misses a chunk Node delivers it (`from/data/iteratorKeep/sync`); 2 exit cells; `t1`'s 4 rows.

Corrected 2026-12-01 (PR #516, review round 1; found by unit 9-i): the carrier and library programs do not observe the order, but under it
Node's core does not call back at all where Node's does — live Node with rifty's ticks gives the same. On plain core streams, pinned as hangs with
that column live beside them (`isolate-host/tests/stream-core.test.ts` «hangs of the tick order», `fixtures/stream-core/tick-order-hangs.cjs`):
- `pipeline(failing async generator, writable, cb)` into a writable that has closed or finished (`autoDestroy: false`), and
  `promises.pipeline` of it: Node `EX` / `ERR_STREAM_WRITE_AFTER_END`. Main threw `TypeError` at a generator stage.
- `for await` over `new Readable().wrap(source)` of an aborted `Readable.from`, a few promise turns after the abort: Node throws `ABORT_ERR`; main hung too.
- Inside a promise job: a writable with an asynchronous `construct`, `write(); destroy()`, a promise turn, `end('E'); end(cb)`: Node `cb
  ERR_STREAM_DESTROYED`. (From the script's synchronous part Node does not call back either.) `destroy()`'s tick, which fails the buffered
  write, runs before the next promise job under rifty's ticks and after it in Node (unit 9-i's reading). Main hung too.

Unit 9-i (2026-12-01): Node's fs streams in the isolate, 4085 lifecycle cells against live Node (`isolate-host/tests/fs-streams.test.ts`,
`fixtures/fs-streams/lifecycle.cjs`). Live Node with rifty's ticks changes 12 of them, and they are the 12 the guest differs in (beside
web-stream ceilings), value for value (`fs-stream-lifecycle-ticks.json`). Six are hangs where Node settles:

| cell | Node | rifty, and Node with rifty's ticks | main |
|---|---|---|---|
| `pipeline(async function* () { yield; throw }, ws, cb)`, ws finished with `emitClose: false` | `cb EFAIL` | no callback | `TypeError` at the call |
| the same, ws closed | `cb EFAIL` | no callback | `TypeError` at the call |
| the same, ws `autoClose: false`, finished | `cb ERR_STREAM_WRITE_AFTER_END` | no callback | `NotImplementedError` at `createWriteStream` |
| `promises.pipeline(async generator, ws)`, ws `autoClose: false`, finished | rejects `ERR_STREAM_WRITE_AFTER_END` | never settles | `NotImplementedError` at `createWriteStream` |
| in a promise job (the main script's synchronous part hangs in Node too): `ws.write(); ws.destroy()`, `await null`, `ws.end('E'); ws.end(cb)` | `cb ERR_STREAM_DESTROYED` | no callback | no callback |
| `new Readable().wrap(rs)` over a pre-aborted `rs`, `for await` | throws `ABORT_ERR` | never settles | never settles |

The other six: `writableLength` read one promise turn after `destroy` (5), one byte landed before the error (1). Not the fs streams': on
plain core streams, `const w = new Writable({ write(c, e, cb) { setImmediate(cb); } }); w.end('x'); w.once('close', async () => { await
null; pipeline(async function* () { yield 'z'; throw new Error('EX'); }, w, console.log); })` → Node logs `EX`, the guest (and Node with
rifty's ticks) nothing. Counted in the guest over the 10 carrier and 14 office-library programs (`require('stream')`'s functions, not a
package's own `readable-stream`): `pipeline` into an ended destination 0 of 1, `end(cb)` on a destroyed stream 0 of 30, `wrap` 0.
