---
area: runtime-js
status: draft
title: "`process.nextTick` takes Node's place against promise jobs on every host — which mechanism per host, at what cost, and which rows the browser hosts cannot reach"
created: 2026-11-29
why: "Node's stream core (PR #471, wired by streams unit 8c) schedules through `process.nextTick`; rifty runs a tick as one more microtask, so a tick queued inside a promise job, after `await` or in an async iterator runs before later promise jobs where Node runs it once the microtask queue is empty, and a stream beside an `await` shows it (the three review programs below)"
sources: [docs/backlog/runtime-js/reference/next-tick-order/README.md, docs/backlog/toolchain-build/parity-runner-next-tick-after-promise-jobs.md, docs/backlog/runtime-js/late-unhandled-rejection-drain.md, docs/backlog/runtime-js/node-eval-unhandled-rejection-timing.md, docs/backlog/epics/node-streams-as-in-node/map.md, "PR #471 outside review (manager-relayed, 2026-11-29)"]
code: [packages/runtime-js/src/builtins/process.ts, packages/runtime-js/src/ipc/install-process.ts, packages/runtime-js/src/builtins/child_process-exec.ts, packages/isolate-host/src/child/main.ts]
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
- R4 — a throwing tick goes to `'uncaughtException'`; the ticks left run at the next scope close
  (the handler's own callback, a due timer or an immediate: a race in the table's last row).
- R5 — `process.exit()` in a tick: nothing more runs but `'exit'` listeners.

### rifty today

`nextTick` (`builtins/process.ts`): an array, drained by one `queueMicrotask` armed by the first
entry (FIFO with promise jobs). `patchPromiseForNextTick` replaces `Promise.prototype.then` so
every then-callback drains pending ticks first; installed by `installNodeRuntime`
(`ipc/install-process.ts`: every Node kernel Worker — Workbench, SDK, in-process `node -e`), by
`installProcessGlobals` (REPL, isolate guest) and by the in-realm `child_process` script path
(`child_process-exec.ts:155`). The parity runner's default mode calls none.

### Program × host (`=` equals Node)

Node: 300/300 alone, 304/304 under load (16 parallel + 8 burners), unless noted. rifty:
in-process 5 runs per setup, isolate 30, Workbench / SDK 10; every rifty cell one line in all its
runs. Hosts: **D** parity runner default mode (in-process, Node's globals but rifty's `process` and timers required, no patch); **E** runner
`node -e` (in-process kernel Worker, production install); **I** isolate `runCode` / sandbox
`exec`; **W** Workbench (COI, `node` from the shell); **S** SDK (no-COI).

| program | Node | D | E | I | W | S |
|---|---|---|---|---|---|---|
| top level: `nextTick(t); then(p)` | `t,p` | = | = | = | = | = |
| top level: `then(p); queueMicrotask(q); nextTick(t)` | `t,p,q` | `p,q,t` | = | = | = | = |
| top level: `queueMicrotask(q); (async () => { await null; a })(); nextTick(t)` | `t,q,a` | `q,a,t` | same | same | same | same |
| in a tick: tick + promise | `t1,t2,p` | = | = | = | = | = |
| in a promise job: tick + 2-link chain | `p1,p2,p3,t` | `p1,t,p2,p3` | same | same | same | same |
| in `queueMicrotask`: tick + nested | `q1,q2,q3,t` | `q1,t,q2,q3` | same | same | same | same |
| after `await`: tick + 2 awaits | `a1,a2,a3,t` | `a1,t,a2,a3` | same | same | same | same |
| async generator `for await` body: tick + promise | `ita,pa,itb,pb,end,ticka,tickb` | `ita,ticka,pa,itb,tickb,pb,end` | same | same | same | same |
| two timers, each tick + promise | `A,tA,pA,B,tB,pB` | = | = | = | = | = |
| two immediates, each promise + tick | `A,tA,pA,B,tB,pB` | `A,pA,tA,B,pB,tB` | = | = | = | = |
| `fs.stat` callback: promise + tick | `cb,t,p` | `cb,p,t` | = | = | = | = |
| `fs.promises.stat` continuation: tick + promise | `cb,p,t` | `cb,t,p` | same | same | same | same |
| nested tick → job → tick → job | `t1,p0,p1,p1b,t2,p2` | `t1,p0,p1,t2,p1b,p2` | same | same | same | same |
| `nextTick(fn, 'x', 2, undefined)` | `3:x/2/:true` | = | = | = | = | = |
| `exit()` in a tick | `t1` | `t1,exit,p` (harness: no exit) | = | = | = | = |
| ESM top level | `p,t` | — | — | ESM loud throw (ADR-0568) | `t,p` | `t,p` |
| review: 12 awaits beside `Readable.from([1,2]).map(f).toArray()` | `c0,c1,m1,c2,…,c11,m2,done1,2` | `c0,c1,c2,c3,m1,c4,…,c7,m2,c8,…,c11,done1,2` | same | same | same | same |
| review: 12 awaits beside `stream/promises.pipeline` | `got,c0,…,c11,done` | `c0,c1,got,c2,…,c5,done,c6,…` | same as D | `runCode` as D; `exec` `…,c4,done,c5,…` | as `exec` | as `exec` |
| review: ticks in a `for await` body over `Readable.from` | `ita,paA,itb,pbA,tickaA,tickbA,end` | `ita,tickaA,paA,itb,tickbA,pbA,end` | same | same | same | same |
| rows 1, 5, 7, 9 in a `worker_threads` Worker | Node's 4 lines | — | — | no Worker | rows 5, 7 as above, 1, 9 = | loud throw |
| the same 4 rows, each in a child process | Node's 4 lines | — | — | no children | as Worker | loud throw |
| unhandled rejection (handled), handler queues tick + promise; an immediate | `t,p,ur:x,tu,pu,imm` | — | race | `t,p,imm,ur:x,tu,pu` | same | same |
| `beforeExit`: tick + promise | `be,tb,pb` | `""` | `""` | `""` | `""` | `""` |
| throwing tick (handled), then tick, promise, timer | race: `t1,ue:boom,t2,p,timer` 258/300 alone, 242/304 load; else `…,timer,t2,p` | Node's majority line | same | same | same | same |

Order rows (the first 21, Worker and child counted apart), equal to Node of those each host runs:
D 4 of 18, E 8 of 18, I 8 of 18, W 8 of 21, S 8 of 19. Differences by kind:

1. a tick queued inside a microtask runs at the drain microtask's FIFO place, not after the
   queue empties (R2) — promise job, `queueMicrotask`, after `await`, async iterator,
   `fs.promises`, nesting, ESM top level, Node's own and rifty's streams: every host that runs the row;
2. R1 broken: a tick after a microtask queued earlier in the same callback runs after it — on the
   patched hosts when that microtask is not a then-callback (`queueMicrotask`, an `await`
   continuation: row 3; likely part of the review rows), on D for every kind (no patch: rows 2, 10,
   11; the D side is `toolchain-build/parity-runner-next-tick-after-promise-jobs`). D's `exit()` row
   is the harness (not pinned).

Not this item's (last three rows): the rejection against a queued callback is
`runtime-js/late-unhandled-rejection-drain` (browser hosts) and
`runtime-js/node-eval-unhandled-rejection-timing` (isolate, `node -e`; E races: Node's order 10/10
once, the immediate first 5/5 another time); `beforeExit` is never emitted
(`runtime-js/process-before-exit-event`); the throwing-tick row is a Node race and rifty gives
Node's majority line. Without listeners (isolate `runCode` / `exec` 5/5, Node 20/20; W, S not run):
a fatal tick after a queued `then` — Node exit 1 without it, rifty prints `then-ran` first
(`runtime-js/sync-fatal-queued-microtasks`); an unhandled rejection beside an immediate and a
timer — Node exit 1 before either, rifty runs both (`runtime-js/node-eval-unhandled-rejection-timing`).

### Who observes it today

- code that awaits (or chains promises) beside a stream: the three review rows ran on today's
  hand-written streams (`packages/io/src/streams`, the core is unwired) and differ (`m1`, `got`,
  `done` land links earlier or later than in Node). Those streams schedule with `queueMicrotask`
  (10 sites) and `process.nextTick` (Writable callbacks, `writable.ts:130`): the same microtask
  FIFO, so a `nextTick` fix alone moves only the latter; Node's core (8c) schedules through
  `nextTick`, so after 8c every stream step follows this item;
- `async` code, `for await` loops and `.then` chains that call `process.nextTick` (directly or
  through a library: event emitters deferring an `'error'`, `queue-microtask`/`setImmediate`
  shims, test runners) and log or branch on what ran first;
- code mixing `queueMicrotask` or an `await` continuation with a `nextTick` in one callback;
- ES module entries (`process.nextTick` at top level runs before the module's promise jobs);
- code that inspects `Promise.prototype.then` (its name, `toString`, stack frames) or replaces
  `globalThis.queueMicrotask`.
Unaffected: a tick against the promises of the same timer, immediate, fs callback or CJS main, ticks
queued from ticks, and anything that only awaits the tick's effect without comparing order.

### Why, per host

- rifty's tick is a microtask: there is nothing after "the queue is empty" in the realm. The `then`
  patch moves ticks ahead of then-callbacks only: it fixes R1 when the tick comes after a promise in
  the same callback (rows 2, 10, 11, D against the rest) and sees no `queueMicrotask`, native `await`, async iterator
  step or host promise reaction. It runs ticks *earlier*, never later, so it cannot give R2.
- In-process (a Node host realm): the host's own `process.nextTick` is R1+R2 exactly; rifty does
  not use it.
- Isolate: isolated-vm 7.0.2 runs a full checkpoint when each host→isolate call returns; a nested
  call does not checkpoint; no microtask hook in its API (reference README). The host drives every
  turn, so "after the checkpoint" is the moment the host's call returns.
- Workbench / SDK (Chromium realms down to 108): the checkpoint is the browser's. HTML's microtask
  checkpoint runs no page code after the queue empties (it then queues the rejection notification
  as a task); what runs next is the browser's task selection. Measured: Chromium 108 and 148 only.

### `Promise` as a guest sees it

With the patch (E, I, W, S; not D): `Promise.prototype.then.name` `''` (Node `then`), its source
not `[native code]`, an extra `wrapF` frame in a then-callback's stack (`cbFrame>wrapF`). Length 2,
descriptor, `Symbol.species` subclassing and the receiver `TypeError` are Node's. A guest replacing
`globalThis.queueMicrotask` sees rifty's nextTick call it (E, W, S: `guest-qm,t,p`; I = Node: the
bundle binds its own). A guest replacing `globalThis.Promise` breaks the run after main on W and
every later command of an SDK sandbox — `runtime-js/post-guest-paths-use-replaceable-intrinsics`.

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
  `nested` Node's. One call per re-entry, load 3.5: `applySync` ≈ 1.6 µs (10 000 awaits on ticks
  16–18 ms; today 10–15, Node 11) but it holds the pool worker's event loop while the guest's ticks
  run; `apply` ≈ 57 µs (same loop 557–588 ms).
- Workbench / SDK: `scheduler.postTask({ priority: 'user-blocking' })` — Chromium ran it before a
  due timer, a port message posted before and a message from the page queued before (6/6, 108 and
  148; a 100 000-hop chain let none of them in: `postTask-starve-probe.mjs`), 4–11 µs per hop. Emulated in guest code
  (`proto/`): Node's on W and S (5/5 each) for the 13 rows it covers — top level ×2, in a tick, in a
  promise job, `queueMicrotask`, after `await`, async iterator, timers, immediates, `fs.stat`,
  `fs.promises`, nested, arguments; 1e4 awaits on ticks 25–34 ms (today 5–10, Node 11), 1e5 ticks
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
  108 and 148 only);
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

## Question

B is the only candidate that reaches the kind-1 and kind-2 rows (in-process and isolate as measured;
the browser half needs a gate that hops, not designed); its per-host halves differ in mechanism and cost.
Owner-level choices before a `ready` contract (owner: user, each):
1. isolate: synchronous re-entry (≈ 1.6 µs per tick batch queued in a microtask; holds the pool
   worker's loop — the other isolates' turns — while the guest's ticks run) or asynchronous (no
   hold; ≈ 57 µs per batch: the 1e4 await-on-tick loop ≈ 50× Node's time; a stream not measured)?
2. browser hosts: is Node's order there worth ≈ 2.5–3 µs per tick batch queued in a microtask
   (1e4 await-on-tick 25–34 ms vs 5–10), with two residuals as compat ⚠️ — a guest turn the browser
   enters directly (to be listed by a sweep first) and the reliance on Chromium's task priority?
3. order against streams unit 8c: B before 8c, or 8c's stream rows pinned to this item meanwhile?

Not verified: B in product code on any host; stream programs under B; `Promise` with the patch removed; R3 and R4 under B;
the isolate's re-entry with the host's real bridge (timers, fs turns); Chromium other than 108 /
148, Firefox, WebKit; the REPL (`riftyProcess`); which guest entries are foreign turns.

## Carriers (pinned today, owner this item)

- in-process: `tools/node-parity-runner/cases/process/next-tick-order.test.ts` (D and E);
- isolate: `packages/isolate-host/tests/next-tick-order.test.ts` (`runCode`, `exec`);
- Workbench / SDK: node-file rows `next-tick-*` (`tests/browser-unit/fixtures/next-tick-order-programs.ts`,
  pins in `node-file-pins.json`; Worker / child rows COI only).

Each prints Node's line beside rifty's; a row that becomes Node's turns red until its pin is `node`.

## Challenge

challenge: 2026-11-29 — finding capture; no premise critic (README §Challenge)
