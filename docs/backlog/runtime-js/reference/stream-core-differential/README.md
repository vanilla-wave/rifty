# The stream core's differential: its rows

Documentation of `tests/integration/node-streams-differential.test.ts` (unit 8a, PR #471; its contract is
deleted on done). The data is in that file and wins over this one: `PINNED` (Node's value, rifty's, the owner),
`RACES`, `NOT_RUN`, `MOVED_ROWS`, `EXIT`. The comparison: `node-streams-differential/compare.ts`.

## Columns

Live Node v24.16.0; the generated core on Node's own bindings (`node-core.cjs`, `--expose-internals`); the same
core on rifty's (`rifty-core.mts`), each a child process. In the two core columns a program's `stream`,
`stream/promises` and `fs` stream classes are the core's (`fs` as `lib/fs.js` exposes them, `fs-facade.cjs`).
The second column equals the first on every row: the generated text is Node's.

The rifty column runs in a Node process on the memory VFS, with the hosts' own setup
(`installProcessGlobals`: rifty's `process` global, `Promise.prototype.then` patched), one `process` for the
program and the core, rifty's lifecycle code (uncaught dispatch, the browser hosts' fatal report, `beforeExit`,
exit code) over Node's event loop. What stays Node's there, so each host proves it itself: the event loop,
timers, microtasks, and the host globals the bindings capture (`AbortController`/`AbortSignal` with their
`EventTarget`, `ReadableStream`, `WritableStream`, the queuing strategies, `TextEncoder`, `Blob`,
`SharedArrayBuffer`, `queueMicrotask`).

## Rows of the goal's ownership table

`docs/backlog/epics/node-streams-as-in-node/reference/results/ownership.txt` names a row's last unit; a pin
here names the binding's owner, since the differential bypasses the wiring.

| ownership rows | here |
|---|---|
| in-process `m1`, hook matrix, `m2`, `m3`, `m6`, `m7`, `m8` | equal |
| in-process `m4`, `w1`, `c-*` (10 programs) | equal (`w1` `win-4.out`: a race) |
| `m5` | equal (`member types` since `fs.writev` landed, 2026-12-09); its 16 MiB row runs as `m5b-write-16mib` |
| `m10` | 2 rows pinned: the program counts through `process.getBuiltinModule` |
| `b1` | equal but fs.read vs timer (pinned in its race); «fs.writev / fs.fsync …» equal since 2026-12-09 |
| `m9` | 3 «stopping listener» rows pinned; `map`, `reduce` equal |
| parity `cases/stream` (70), `cases/fs` stream cases (7) | 76 run, equal; 1 not run (node-cli-eval) |
| isolate rows, Workbench `chromium-fd`/`chromium-d` rows | not here: Node's bindings exist only in a Node process |
| `zlib-diff` | not here: zlib unit 3's entry criterion |

8b's consumer programs (`g-*`): `g-gzip-alone` and `g-web-streams` equal, `g-process-stderr-pipeline` pinned;
the others are in `NOT_RUN` by what a run of the three columns gave.

## Local programs (`node-streams-differential/programs/`)

Each says in its head what it runs; here, what it found.

| program | result |
|---|---|
| `p1-intrinsics-replaced` (55 rows, a process each): a guest replaces an intrinsic after load | the bindings capture, the rifty modules behind them do not: 20 items pinned, each read site in `runtime-js/post-guest-paths-use-replaceable-intrinsics` (one a silently lost run: `queueMicrotask` a no-op, exit 0 and no output); `shift`/`splice` throwing: the fatal report. Not rows: `pop`, `apply` — they end Node's own process outside the core |
| `t1-tick-order` (5, a process each): ticks against promise jobs | 4 pinned (live Node 300 of 300 on each row); the main-module row equal |
| `p2-emitter-store`, `e4-emitter-surface` | equal (`events` is Node's text, PR #482) |
| `e1`, `e2`, `e3` | the fatal report's form; `e3` the warning's hint |
| `p3-function-names` | equal but 2: rifty's inspect prints no own properties of a function |
| `p4-binding-paths`, `f1-file-url` | equal but the warning's hint; `f1`'s error text |
| `p5-process-members` (8, a process each) | equal but an empty `Uint8Array` path |
| `s2-module-retry`: a module whose evaluation throws is evaluated again | equal |
| `m1-hooks-matrix`, `m5b-write-16mib` | equal (a race in the first) |

## Pins by owner

46 rows and one race outcome, 2026-12-01; 44 since `fs.writev`/`fsync` landed (2026-12-09).

| owner | rows |
|---|---|
| `runtime-js/post-guest-paths-use-replaceable-intrinsics` | 24 (`p1`, 20 items) |
| `runtime-js/next-tick-order-as-node` | 4 (`t1`) |
| `runtime-js/browser-host-realm-uncaught-fatal-report` | 4 (`e1`, `e2`, `p1` shift, splice) |
| `runtime-js/stream-core-abort-listeners-host-event-target` | 3 (`m9`) |
| `runtime-js/process-get-builtin-module` | 2 (`m10`) |
| `runtime-js/process-versions-node-honesty` | 2 (`p4`, `e3`) |
| `runtime-js/inspect-default-format-gaps` | 2 (`p3`) |
| `runtime-js/file-url-host-error-platform` | 1 (`f1`) |
| `runtime-js/fs-empty-path-opens-cwd` | 1 (`p5`) |
| `runtime-js/process-stdio-writable-end-surface` | 1 (`g-process-stderr-pipeline`) |
| `runtime-js/loop-phase-of-current-turn` | the race outcome (`b1` fs.read vs timer) |

A pinned row that turns equal is red until its pin goes: the PR that lands the owner drops it.

## Load

One item at a time (three processes) below 16 cores, five at 16 and more. Fifteen processes on a four-core runner slowed
the files beside them past their 5 s test timeouts (PR #471 review round 5: `installer.contract.test.ts` 106 s
instead of 58; one item at a time: 52.9 and 56.1). No row judges the machine's speed: a fixture's own verdict in
seconds over heavy work is moved (`MOVED_ROWS`, round 6).

## The bindings' probe and mutants

`bindings-vs-node.mts` holds every binding to Node's on the same inputs; `bindings-mutants.txt` is the committed
result of `mutate-bindings.mts` (header: the head it ran at). Three rounds of hand-built primordials produced
502 mutants; 296 went when `primordials` became Node's own file, and those of the core's `primordials`
parameter and of a registry of cores when both went (round 5).
