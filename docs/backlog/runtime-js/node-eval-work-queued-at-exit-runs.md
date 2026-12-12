---
area: runtime-js
status: draft
title: Work already queued when process.exit() runs still executes
created: 2026-11-22
why: Node ends the process inside exit(); rifty records the terminal and the realm ends later (the drain's next tick, or the kernel's async control exit), so what the realm already queued still runs — invisible in the isolate host (output dropped, status fixed) but it costs time there, and kernel children and no-COI commands still print it.
sources: [docs/public/compat/isolate-host.md, docs/public/compat/process.md, docs/backlog/runtime-js/node-eval-queued-exit-overrides-pending-fatal.md]
code: [packages/runtime-js/src/internal/event-loop-keepalive.ts, packages/runtime-js/src/builtins/timers.ts, packages/isolate-guest/src/guest/entry.ts]
---

## Context

Sandbox (ADR-0568): a member of the lifecycle class, compat ⚠️ (row "A run's lifecycle and exit status", measured in `reference/isolate-host-sandbox-lifecycle-class.md`). Owner: runtime-js. Trigger: the next process-exit change in runtime-js, or a sandbox consumer finding a file written after `process.exit()`.

Measured 2026-11-22 (PR #416), `node -e` v24.16.0 runs none of it. Who dispatches what still runs after `exit()`:

- V8: microtasks of the same checkpoint (`Promise.resolve().then(() => process.exit(0)); Promise.resolve().then(f)`),
  one an `'exit'` listener queues. JS cannot drop V8's microtask queue; only ending the isolate/Worker stops them.
- rifty: a timer ripe before the drain's first tick, a timer an `'exit'` listener arms. (`setImmediate` and fs
  callbacks no longer: since PR #468 a process already ending runs no queued immediate and the process end
  settles no fs request — no-COI `no-coi-process-exit-status.spec.ts` rows `immediate`/`fs-callback` = Node.)
  Dispatch points left: `KeepaliveTimerHandle` (`fireTimeout`, `shouldRunInterval`) and `fs-streams.ts`'s
  `queueMicrotask` — shared with kernel children. A queued
  `nextTick` after an exit in `nextTick` already does not run.
- Checked dead end for one point: settling `awaitDrain` at once (`tick()` without the macrotask hop) when a
  terminal already exists stops the isolate host's ripe timers but breaks no-COI `setImmediate` ordering
  (PR #416 external review probe).

Where it shows:

- Isolate host: guest stdout/stderr is dropped once the process has a terminal (`entry.ts` output sink; a natural
  exit takes its terminal only after what its `'exit'` listeners queued ran, as Node prints it), and the status is the terminal's, so
  `runCode` equals Node (corpus `exit-in-microtask-*`, `exit-listener-*`). Left: time — a long queued job delays the
  result, an endless one is `distribution/isolate-host-uncaught-throw-waits-for-microtask-checkpoint` (`timeout`),
  one allocating past the heap limit ends as `termination: 'memory'`. (An `exit()` inside an `'exit'` listener at a
  natural exit drops the earlier-queued microtask's output since 2026-11-29: corpus
  `exit-in-exit-listener-at-natural-exit-queued-microtask`.)
- Isolate host, the diagnostic of an uncaught throw from queued work: `queueMicrotask(() => { throw new Error('AFTER') });
  process.exit(3)` → stderr `Error: AFTER`, exit 3 (Node: empty stderr) at `c2621b50c`: the guest's `writeDiagnostic` →
  `writeHost` bypassed the output drop (same at `50c9d8bf1`). Fixed by PR #421: the realm-uncaught terminal finds the
  exit's terminal and prints nothing (`guest-seam.test.ts`).
- No-COI project command (status Node's, extra output pinned exactly in `declared:` rows of
  `tests/no-coi/no-coi-process-exit-status.spec.ts`): after an `exit()` from a microtask of `-e`, a 0 ms timer, a timer
  and a microtask an `'exit'` listener queues (a `setImmediate` and an fs callback run no more: rows = Node since PR #468); after a synchronous `exit()` or
  one in a timer, a microtask queued before it.
- Kernel children (COI): a microtask queued before a synchronous `exit()` or one in a timer prints (external review
  probe, PR #416; not re-measured here).

Lead, untried (PR #424 cross-review): in the isolate guest every host delivery (a timer's expiry,
an unhandled rejection) already passes one gate on the run phase and runs nothing once the run's
status is out; the runtime's terminal comes earlier — at `exit()` or a fatal thrown in a callback — and
between the two a timer already due still runs (`setTimeout(() => fs.writeFileSync('t', '1'), 0);
Promise.resolve().then(() => process.exit(2))` keeps `t` in a sandbox, Node exit 2 without it; an
endless such timer ends the run `timeout` in both hosts). Closing that gate at the terminal would match
Node on both isolate hosts for host-delivered work, and move `runCode` corpus pins of today's
divergence (they pin rifty's outcome, not Node's: a timer's `exit(0)` overriding a pending fatal,
`node-eval-queued-exit-overrides-pending-fatal`; output of callbacks due beside `exit()`), so it needs
its own contract against live Node; V8 microtasks stay out of its reach.

Twin of `node-eval-queued-exit-overrides-pending-fatal` (the fatal terminal, same deferral). Not a timing
tolerance: a fix ends the realm at the terminal (the isolate host's child sees no request then — ADR-0557 §6
removed a guest-reachable `done`) or stops rifty's dispatchers once the terminal exists (V8 microtasks stay a
ceiling).

2026-11-29 (`runtime-js/next-tick-order-as-node`, in-process `node -e` = the parity runner's kernel Worker): a 0 ms
timer beside `exit(0)` in a tick ran after the exit in 4 of 8 runs (load 20–29; the promise queued before it 8/8).
At a natural exit (that item's row 19, R6): a tick an `'exit'` listener queued (Node: never runs) printed every time, its `appendFileSync` landed 3 of 8 (load 9–16).
That tick is cut off about 1 ms in, silently (load 3–5): a relative `statSync` in `try/catch` logging `ERR` prints
neither branch (`node -e` 5/5, Workbench shell 5/5; review 11/11, 3/3), a 0 ms spin then a log keeps the log, 1 or 20 ms
loses it (5/5 each, both); a `throw` there exits 0 (`node -e` 5/5; Workbench 3–4 of 5, else `Uncaught Error`, exit 1);
the isolate runs it to the end. Not established: the Worker terminated or only its output dropped. Programs:
`runtime-js/reference/next-tick-order/programs/tick-in-exit-listener-{trycatch,spin0,spin1,spin20,throw}.cjs`.

2026-12-07 (#564, `t3/declared-race-564`): kernel children are Node's for an explicit `exit()`. The Worker
bootstrap publishes `KernelProcessSpec.awaitTermination`; `exit()` posts `control:self-exit` and blocks on
it (`Atomics.wait`) until the kernel's `_finishTerminal` terminates the Worker — V8's queue is never
drained again. `node -e` sends the frame inside `exit()` when its flush is synchronous (no `-p`, or a value
that is no promise). Node v24.16.0 600/600 `t1,exit`, `before` (row `exit-in-tick`, `node main.js` + `-e`);
parity `process/eval-exit-lifecycle` rows `exit-*` (finally, catch, queued microtasks, `await` in a timer, `-p`),
node-file COI pin `node`. Left: no-COI commands (one realm for every command); no-COI child Workers (not
built: no `awaitTermination`; open question whether a blocking `exit()` on their synchronous XHR is ended by
the parent on the frame); the isolate (one thread; above), `-p` with a promise value and a later `exit()`
(the print awaits a snapshot turn), and the fatal paths (an uncaught throw or rejection: not blocked here;
`node-eval-queued-exit-overrides-pending-fatal`, node-file `fatal-with-queued-timer`).

2026-12-07 (`t3/fatal-queued-timer`): rifty's timer dispatchers are closed. `setTimeout`/`setInterval`'s host
callback runs nothing once the process is ending (`isActiveProcessExiting()`: `exit()`, a fatal; Node's
`listOnTimeout`), so a timer due beside `exit()` or armed by an `'exit'` listener runs nothing on every host:
no-COI rows `ripe-timer`/`exit-listener-timer` = Node, isolate corpus `throw-in-timer-queued-exit-zero`, sandbox
`a timer due beside an exit() never runs`. Left here: V8 microtasks (above) and `fs-streams.ts`'s `queueMicrotask`.

Also left (#614 review, 2026-12-07): in a kernel child that has ever created a nested Worker (a
`worker_threads` thread, an async `child_process` child; `execSync` does not count — the parent creates its
child), `process.exit()` unwinds as before and work queued before it may still run (`hasSpawnedWorker()`:
one-way, realm-wide `globalThis` key, set at `new Worker` in `spawnKernelWorker`). Blocking such a realm can
park it with a nested Worker's termination notice queued (terminated, reaped, or self-closed); its owner
terminates the busy realm and Chromium drops the notice, keeping the thread (ADR-0548). Measured on the way:
a latch at `terminate()` only left `w.terminate(); exit(4)` clean in dev but missed a child that closed itself
before its reap (`spawn` → `'close'` → `exit(8)`: prod, Workers left after 4 runs 1,1,2,3 vs main 0,0,0,1).
With the latch at creation the latched path is main's code (for `node <file>` only the latch read differs;
under `node -e` the flush resolves a few microtasks sooner, same task). Prod, 20 runs, fresh page each side:
`terminate(); exit(4)` 20/20 runs left a Worker on both; `spawn` → `'close'` → `exit(8)` 11/20 vs main 9/20,
queued `late` printed 10/20 vs 15/20 (dev: 4 of 10 vs main 5 of 10) — the residual
`kernel/nested-worker-notice-drop-residuals` owns; the rows assert no Worker count for these two shapes. Not latched: a
guest's own DOM `Worker` (not Node's; the realm exposes the browser global) — a probe `new Worker(blob)` →
`onmessage` → `terminate(); exit(9)` exited 0 before its Worker answered (dev 10/10, main too), 0 left;
open question whether a program that keeps the loop alive for it leaks. Open question (#614 review): under
`-p` the park is decided before the value is formatted; a getter that the formatter runs and that spawns a
nested Worker then parks a realm that has one (no leak reproduced). The
thread's own realm creates no Worker, so `process.exit()` inside a `worker_threads` thread blocks: its queued
work no longer runs (dev main printed it 3/6). No reset: no script-visible signal says a notice arrived. Kill
conditions: Chromium delivers a child's notice queued before its parent's shutdown (ADR-0548's), or nested
Workers are spawned by the owner-side realm instead of the guest realm. Rows: browser-unit
`nested-worker-retirement` «process.exit() beside nested Workers», e2e-prod `worker-exit-shapes`, kernel
`spawn-worker-latch.fault.test.ts`.

2026-12-10 (exit-output-seal PR): such an unwinding realm seals its own stdout and stderr at the
explicit `exit()`'s request, after the `'exit'` listeners (`KernelProcessSpec.sealOutput`). Its queued work still
runs but prints nothing, as in Node. Before, that output raced the parent's cut: it printed on `main` 9, 7 and 6
of 10 runs on the timer, promise and Worker `'message'` routes, and node-file row
`worker-threads-terminate-in-exit-listener-exit` (the shape of `vite build`'s exit) ejected a queue run. Rows: node-file COI `exit-output-seal-*`.
Left here: the work runs, and its other effects stay declared. What was run: queued as a microtask and as
a timer, the work wrote a file from the realm itself, posted a message its Worker turns into a file
write, and stored to a `SharedArrayBuffer` its Worker waits on. Results: a `main` probe, 10 runs each
(load ~12), none landed; node-file COI rows `exit-output-seal-effects-{microtask,timer}` on this PR,
`witness=absent`, as live Node (20/20 each). What keeps them out is not placed, and the `main` probe
printed nothing from that work, so how far it gets is open. A write that lands is not excluded.

2026-12-11 (#763 review): under `node -e` such a realm handed its explicit `exit()` to the eval drain
(`beginNodeEvalExplicitExit` not `direct`: only a parked realm was), so the end request and the seal waited
for the drain's next turn and the queued microtask and tick printed (rows `exit-output-seal-eval-{timer,promise}-child`
20/20, Node none; from a file 10/10 = Node). Now every kernel child sends both inside `exit()` when the eval
flush is synchronous; `-p` with a promise value keeps the drain path (its print first).

2026-12-12 (#763). A queued throw in a started Worker's message handler can escape the stdout and stderr seal through a browser error event. A committed explicit end now stops fatal dispatch too. COI rows `exit-output-seal-queued-*` queue throws and rejections before exit and in the listener. Natural and called-off exits retain their own dispatch.

## Challenge

challenge: 2026-11-22 — finding capture; no premise critic (README §Challenge)
