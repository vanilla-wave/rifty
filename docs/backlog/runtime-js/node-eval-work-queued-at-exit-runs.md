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

Also left (#614 review, 2026-12-07): a kernel child that has terminated or reaped a Worker it spawned
(`worker.terminate()`, an ended `child_process` child, `execSync`) unwinds as before
(`hasTerminatedSpawnedWorker()`, one-way): blocking it parks the realm with that child's termination notice
possibly still queued, its owner terminates the busy realm and Chromium drops the notice, keeping the thread
(ADR-0548). Measured (COI Workbench, Chromium, 6 runs, `page.workers()` 5 s later): `w.terminate(); exit(4)`
left a Worker 6/6 with a blocking `exit()` for every realm, 0/6 on main and with the latch; `exit()` beside a
live or starting thread, `exit()` inside the thread: 0/6 on all three heads. `execSync` then `exit(7)` with a
queued microtask: exit 7, `child` as Node, its `late` 3 of 10 on main and 0 of 6 with the latch (the same
unwind: a race, the declared difference; the browser row accepts both).
No reset: no script-visible signal says the notice arrived. Kill conditions: Chromium delivers a child's
notice queued before its parent's shutdown (ADR-0548's), or nested Workers are spawned by the owner-side realm
instead of the guest realm. Row: browser-unit `nested-worker-retirement` «process.exit() beside nested Workers».

## Challenge

challenge: 2026-11-22 — finding capture; no premise critic (README §Challenge)
