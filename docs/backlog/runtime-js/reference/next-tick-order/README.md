# nextTick order probes (2026-11-29)

Evidence for `docs/backlog/runtime-js/next-tick-order-as-node.md`. Throwaway: deleted with the item. Checkout
main `41e7d5af3`, Linux x64 (20 cores, shared: load average next to each run), Node v24.16.0,
Chromium 148.0.7778.96 (Playwright 1.60) and 108.0.5359.29 (Playwright 1.28.1 build 1033, `executablePath`).
The committed carriers take their programs from `tests/browser-unit/fixtures/next-tick-order-programs.ts`;
`programs/` here is the probe set (plus rows not committed: `before-exit`, `throwing-tick`,
`unhandled-rejection`, `uncaught-handler-ticks`, `fatal-tick-after-then`,
`fatal-rejection-beside-callbacks`, `replaced-promise`, `bench`; `in-worker` / `in-child` are committed in the
fixture's own form). Every file here backs a table cell, a cost or a ceiling line below.

## Rerun (repo root, `export PATH=<node v24.16.0>/bin:$PATH`, `R=docs/backlog/runtime-js/reference/next-tick-order`)

- Node column: `$R/node-oracle.sh 300 [program…]`; under load:
  `flock /tmp/rifty-heavy.lock $R/node-oracle-load.sh`.
- In-process D / E: `node $R/gen-parity-probes.mjs $PWD && $R/inproc-loop.sh $PWD 5 [cjs-<p> | eval-<p> …]`,
  then delete `tools/node-parity-runner/cases/zz-ntprobe/`. Cases come from the fixture bodies as the
  carrier builds them; the witness rows get no `eval-` case (their writes fail the harness's VFS
  audit unless pinned: the carrier pins them). A failed run prints `ERROR` and the loop exits 1.
- Isolate: `pnpm --dir packages/isolate-host build && pnpm exec tsx $R/isolate-probe.mts $PWD 30 [program…]`.
- Workbench: `cp $R/workbench-probe.spec.ts tests/browser-unit/zz-ntprobe.spec.ts`, then
  `NT_N=10 NT_OUT=<file> [NT_ONLY=a.cjs,b.cjs] [NT_PROTO=1] RIFTY_PLAYGROUND_PORT=<free> npx playwright test --config playwright.browser-unit.config.ts zz-ntprobe`; delete the copy.
- SDK: `cp $R/sdk-probe.spec.ts tests/no-coi/zz-ntprobe.spec.ts`, then the same env with
  `RIFTY_NO_COI_PORT` / `_ORACLE_PORT` / `_RESOURCE_PORT` free and
  `npx playwright test --config playwright.no-coi.config.ts --project=chromium zz-ntprobe`; delete the copy.
- Chromium (no rifty): `node $R/chromium-hook-probe.mjs [chrome]`, `node $R/rejection-fence-probe.mjs [chrome] 5 mc`,
  `node $R/postTask-starve-probe.mjs [chrome]`; Chromium 108 = Playwright 1.28.1's build 1033
  (`https://playwright.azureedge.net/builds/chromium/1033/chromium-linux.zip`, unzip by hand:
  that Playwright's own extraction leaves it incomplete under Node 24).
- isolated-vm: `node $R/proto/isolate-reentry.cjs "$(realpath packages/isolate-host/node_modules/isolated-vm)"`.
- Candidate B gate: `node $R/proto/gate-lose.cjs $R/proto/gate-prog.cjs`.
- Costs: the `bench.cjs` row of any of the above.

| file | what, how |
|---|---|
| `programs/*.cjs`, `esm-top.mjs` | one program each; prints its log at `'exit'`, except `exit-in-tick` (each value at once, plus `witness.txt`) and `tick-in-exit-listener` (each value at once) |
| `node-oracle.sh N` | each program N times under `node`, each run in a fresh dir (` | w=` the witness); distinct lines with counts. 300 runs, load 3.5–5.1 |
| `node-oracle-load.sh` | 16 copies × 19 runs (304) beside 8 CPU burners, under `flock /tmp/rifty-heavy.lock`; load 10–31 |
| `gen-parity-probes.mjs REPO` + `inproc-loop.sh REPO N` + `inproc-probe.ts` | the parity runner's rifty side only, one generated case per program, a fresh runner process per run: `cjs-*` = default in-process mode, `eval-*` = `kind: 'node-cli-eval'` (kernel Worker, production install). 5 runs, load 4.5–5.1 |
| `isolate-probe.mts REPO N` | `runCode(source)` and a sandbox's `exec('main.cjs')`, after `pnpm --dir packages/isolate-host build`. 30 runs, load 5 |
| `spin-hold-probe.mts REPO <program> <runCode\|exec>` | the isolate's step 0 (2026-12-06): a spinning program (2 s deadline) and two neighbours on its pool worker; run over main's, the synchronous and the shipped build (item §Isolate half) |
| `carrier-cost.mts REPO N` | `exec` wall time of the `c-*` carriers, the `zlib-scenario` steps and exceljs fixtures, N fresh sandboxes each; once over main's `packages/isolate-host/dist`, once over the branch's (2026-12-06, quiet, under the heavy lock) |
| `rifty-ticks.cjs` | `node --require` it: rifty's microtask-and-`then`-patch tick order in live Node (the browser hosts' and in-process; the isolate's until ADR-0587); was `isolate-host/tests/fixtures/` |
| `workbench-probe.spec.ts` | copied to `tests/browser-unit/`; `node nt/<file>` from the COI Workbench shell. 10 runs, load 4–6 |
| `sdk-probe.spec.ts` | copied to `tests/no-coi/`; `project.run('node <file>')` in one no-COI SDK sandbox, Worker/child rows last. 10 runs |
| `chromium-hook-probe.mjs [chrome]` | a dedicated Worker, no rifty: from a promise job, every scheduling primitive beside a 20-link `await` chain, a timer already due, a port message posted before and a message from the page queued before; when `unhandledrejection` arrives; cost of one hop (10 000 sequential) |
| `proto/proto.cjs`, `proto/run.cjs` | candidate B emulated in guest code over the browser hosts (`NT_PROTO=1` in both specs) |
| `proto/isolate-reentry.cjs` | candidate B's isolate half on bare isolated-vm 7.0.2: callback scope + host re-entry, `applySync` vs `apply` |
| `postTask-starve-probe.mjs [chrome]` | (from the fresh review) a 100 000-hop user-blocking `postTask` chain against a due timer, a port message and a page message |
| `spawn-runner.cjs` | `node <file>` as a `child_process.spawn` child (the node-file carrier's path); witness at close and 200 ms later (`NT_VIA=spawn` in the Workbench probe) |
| `proto/gate-lose.cjs`, `proto/gate-prog.cjs` | the emulation's gate when it fires (`postTask` made to lose), under Node |
| `rejection-fence-probe.mjs [chrome] [N] [fences]` | (from the fresh review) whether rifty-like turns (`MessageChannel` messages) behind a fence run after Chromium's `unhandledrejection` task; fresh Worker per trial |

## Node (both runs, same line)

Every program one line 300/300 alone and 304/304 under load, except `throwing-tick`:
`t1,ue:boom,t2,p,timer` 258/300 alone, 242/304 load; else `t1,ue:boom,timer,t2,p`. Lines: the item's table.

## isolated-vm 7.0.2

- `applySync`, `apply`, `applyIgnored`: two calls queueing promise jobs → `a,a.p1,a.p2,b` each: a full
  checkpoint ends every host→isolate call.
- A nested call from a sync host callback (`applySync` / `evalSync` inside `ivm.Callback`) does not
  checkpoint: `before,after`; inside a microtask: `m1,m1-after,m2`. `Isolate.prototype` has no
  microtask/checkpoint member.
- Cost, load 21: `applySync` 1.3–1.6 µs/call, `await apply` 109–121 µs/call.
- `proto/isolate-reentry.cjs` (one call per re-entry, load 3.5, 2 runs): `top-then-first` `t,p,q`,
  `in-promise-job` `p1,p2,p3,t`, `after-await` `a1,a2,a3,t`, `nested` `t1,p0,p1,p1b,t2,p2` —
  Node's, both modes, 0–1 re-entries; 10 000 awaits on a tick queued in a promise job: 9 999
  re-entries, `applySync` 15.8–18.1 ms, `apply` 557–588 ms. (A first version with two calls per
  re-entry: 32–35 ms / 1 728–2 224 ms at load 6.)

## Chromium Worker (`chromium-hook-probe.mjs`, 3 runs each)

| | 148 | 108 |
|---|---|---|
| order from a promise job | `queueMicrotask, then, chain-end, postTask-user-blocking, yield,` then the three queued normal tasks (their order varies), `MessageChannel, setTimeout0` | same without `yield` (absent) |
| rejection | `microtask, postTask-user-blocking, MessageChannel-before, unhandledrejection` | same |
| µs per hop: MessageChannel / one shared port / postTask / microtask | 10–41 / 4–15 / 3.7–10.7 / 0.08–0.2 | 18–24 / 18–22 / 5.7–7.9 / 0.23–0.28 |

`setTimeout(0)` hop ≈ 4.1 ms (nesting clamp).

`rejection-fence-probe.mjs '' 5 mc` and with the 108 binary (`mc` fence, 5 trials each), same on both
but one cell: `mainReject` `p,imm-msg,ur:x,imm-cb`; `immReject` (two turns fenced at once)
`A-msg,B-msg,A-cb,B-cb,ur:y`; `immSerial` (one turn at a time) `due-timer,A,ur:y,B,C`; `gateHop`
`ub,imm-msg,ur:x,ub-fence,imm-cb`; `mainRejectBusy` (a page message queued during the turn) 108
`imm-msg,ur:x,foreign,imm-cb` 5/5, 148 the same 4/5, `foreign` before `ur:x` 1/5. The review ran
15 / 10 trials per cell with the same lines.

## Costs (`programs/bench.cjs`: 1e5 ticks at once / 1e4 awaits each on a tick queued in a promise job / 1e5 bare awaits, ms)

| host | today | candidate B emulation |
|---|---|---|
| Node | 35–44 / 11 / 9–10 | — |
| in-process `node -e` (3 runs) | 15 / 5–8 / 12–14 | — |
| isolate `runCode` / `exec` (5 runs) | 15–18 / 10–15 / 5–6 | (bare isolated-vm, see above) |
| Workbench (5 runs) | 9–14 / 5–10 / 5–7 | 9–12 / 29–32 / 3–3.5 |
| SDK (5 runs) | 5–18 / 5–8 / 2–10 | 4.5–10 / 25–34 / 2.7–3.3 |

Warm isolate `runCode('1')`: median 31.9 ms (p10 28.6, p90 33.9; 30 runs, load 5).
Bytes: `proto/proto.cjs` minified 711 B (with the fs wrappers it needs as guest code); the `then`
patch it replaces 289 B.

## Candidate B emulation, rows (`NT_PROTO=1`, 5 runs each, W and S alike)

`top-tick-first` `t,p`, `top-then-first` `t,p,q`, `in-tick` `t1,t2,p`, `in-promise-job` `p1,p2,p3,t`,
`in-queue-microtask` `q1,q2,q3,t`, `after-await` `a1,a2,a3,t`, `async-iterator`
`ita,pa,itb,pb,end,ticka,tickb`, `timer` / `immediate` `A,tA,pA,B,tB,pB`, `fs-callback` `cb,t,p`,
`fs-promise` `cb,p,t`, `nested` `t1,p0,p1,p1b,t2,p2`, `args` `3:x/2/:true` — every line Node's, 5/5.
Gate firing (`node proto/gate-lose.cjs proto/gate-prog.cjs`, `postTask` made to lose): `t,imm,tp` 3/3,
Node `t,tp,imm`. `postTask-starve-probe.mjs` (from the fresh review): a chain of 100 000 user-blocking
hops let no due timer, port message or page message in, 108 and 148.

## Later rows (after the review)

- `top-microtask-first` (`queueMicrotask(q)`, an `await` continuation, then `nextTick(t)`): Node
  `t,q,a` 20/20; isolate `runCode` / `exec` `q,a,t` 5/5; W, S, D, E pinned by the carriers.
- Without listeners (Node 20/20, isolate `runCode` / `exec` 5/5): `fatal-tick-after-then` Node `""`
  exit 1, rifty `then-ran` exit 1; `fatal-rejection-beside-callbacks` Node `""` exit 1, rifty
  `imm,timer` exit 1 (since ADR-0587 `exec` `""`, `runCode` `timer`, 20/20 each).
- `unhandled-rejection` under `node -e` (E): `t,p,imm,ur:x,tu,pu` 5/5 (06:48, load 4.5–5, beside the
  Node oracle loop), `t,p,ur:x,tu,pu,imm` 10/10 (07:10, load 6) and in the carrier's batch run.

## Round 2 (outside review round 1, 2026-11-29)

- New programs (in the fixture and here): `then-before-tick`, `finally-tick`, `thenable-tick`,
  `then-surface`, `exit-in-tick` (now printing directly, with `witness.txt`; the first round's
  version printed at `'exit'` and could not see work after it), `tick-in-exit-listener`,
  `uncaught-handler-ticks` (a declared race). Node 300/300 each (load 10), `uncaught-handler-ticks`
  288/12; the fixture rows' lines re-checked against live Node 20/20.
- `exit-in-tick` with a 0 ms timer beside it (dropped): `node -e` ran the timer after `exit()` in 4
  of 8 runs (load 20–29; writes `before | before,p` 4, `before | before,p | before,p,timer` 4, so the
  promise 8/8), the isolate `exec` 5/5.
- `tick-in-exit-listener` first appended to `witness.txt` from the tick: under `node -e` the tick
  printed every time but the write landed 3 of 8 (load 9–16): the write dropped; Node 300/300 `exit`.
  On the SDK that first version ended without a status (`null`, 4 of 4 carrier runs); without the
  write the SDK equals Node (2 carrier runs).
- Browser outcomes: the node-file carrier with `NODE_FILE_DUMP` (pins in `node-file-pins.json`);
  no-COI 4 runs, COI 3 runs, the same each time.
- `node -e` with a replaced `globalThis.Promise` (`programs/replaced-promise.cjs` as an `eval` case):
  exit 1, stdout empty, `TypeError: Promise.resolve is not a function` at `node-program-lifecycle.ts:109`.
- Isolate re-entry, one call per re-entry, 3 more runs at load 5–14: `applySync` 19.5–32.3 ms,
  `apply` 1 285–1 416 ms.
- Node, `node-oracle.sh 300` at load 12: `then-before-tick` `p1,p2,t`, `finally-tick`
  `f,p1,p2,p3,after,t`, `thenable-tick` `then,p1,a,p2,p3,t`, `exit-in-tick` `t1 exit | w=before`,
  `tick-in-exit-listener` `exit` (its first version, with a witness write, `exit | w=before`), `then-surface` `ownPrototype=false,new=TypeError:then is
  not a constructor` — each 300/300; `uncaught-handler-ticks` `A,ue,B,t-ue,p-ue` 292, `A,ue,t-ue,p-ue,B`
  8. The 16-parallel load run (`node-oracle-load.sh`) did not get the lock within 15 minutes: not run.
- Isolate probe (5 runs each, `runCode` / `exec` with the witness read back): `then-before-tick`
  `p1,t,p2`, `finally-tick` `f,t,p1,p2,p3,after`, `thenable-tick` `then,t,p1,a,p2,p3`,
  `exit-in-tick` `t1,exit` (`exec` w=`before,p,timer` with the dropped timer), `tick-in-exit-listener`
  `exit,tick-in-exit` (first version: `exec` w=`before,tick`), `then-surface` the patched line,
  `uncaught-handler-ticks` `A,ue,t-ue,p-ue,B` (Node's minority line).
- Workbench probe from the shell (1 run): `exit-in-tick` `t1,exit,p`, `tick-in-exit-listener`
  `exit,tick-in-exit`, `then-before-tick` `p1,t,p2`, `in-promise-job` `p1,t,p2,p3`.
- SDK probe (1 run): `uncaught-handler-ticks` `A,ue,t-ue,p-ue,B` (Node's minority line),
  `fatal-tick-after-then` `then-ran` status `null`, `fatal-rejection-beside-callbacks` `imm,timer` exit 1.
  The probe specs now join all stdout lines, and the SDK one runs `replaced-promise` last (it breaks
  the shared realm for every later command).
- Every rerun recipe above was run once on main `b8008af5d` + this branch (oracle N=3, in-process
  N=1 over all 48 cases, isolate N=1, the browser probe specs N=1, the three Chromium probes on 148
  and 108, re-entry, gate); not the load run (lock).

## Round 3 (outside review round 2, 2026-11-29)

Load 0.7–7. Programs: `tick-in-exit-listener-fs.cjs` (now row 19), `tick-in-exit-listener-write.cjs` (round 1's row 19),
`exit-listener-microtask-write.cjs`. Node (`node-oracle.sh 300`): `exit`; `exit | w=before`; `exit mt | w=before,mt`;
`exit-in-tick` `t1 exit | w=before` — 300/300 each. The probe specs now read the witness back (SDK:
`sandbox.fs.readFile`; Workbench shell: a later `node -e`; Workbench `NT_VIA=spawn`: `spawn-runner.cjs`) and the SDK
key carries the completion's `status`.

| program | SDK (5) | Workbench shell (3) | Workbench spawn (5) | isolate `runCode` / `exec` (5) |
|---|---|---|---|---|
| `exit-in-tick` | `t1,exit,p` exited 0, w=`before,p` | `t1,exit,p`, w=`before,p` 3/3 | `t1,exit,p`, w=`before` at close and 200 ms | (round 2) |
| `tick-in-exit-listener` (no fs) | `exit` exited 0 | `exit,tick-in-exit` | `exit,tick-in-exit` | — |
| `tick-in-exit-listener-fs` | `exit`, `status failed`, `exitCode null`, stderr empty | `exit,tick-in-exit` (no `stat-ok`) | the same | `exit,tick-in-exit,stat-ok` |
| `tick-in-exit-listener-write` | `exit`, failed, null, w=`before` | `exit,tick-in-exit`, w=`before,tick` 2/3, `before` 1/3 | `exit,tick-in-exit`, w=`before` | `exit,tick-in-exit`; `exec` w=`before,tick` |
| `exit-listener-microtask-write` | `exit` exited 0, w=`before` | `exit,mt`, w=`before,mt` 2/3, `before` 1/3 | `exit,mt`, w=`before` | `exit,mt`; `exec` w=`before,mt` |

Workbench spawn path with a later independent `node -e` read from the shell (3 runs each):
`exit-in-tick`, `exit-listener-microtask-write`, `tick-in-exit-listener-write` all `before` — the write
is gone, not a stale view in the parent.

In-process `node -e` (`RAW=1 inproc-probe.ts` on the generated `eval-tick-in-exit-listener`): stdout
`exit\ntick-in-exit\n`, stderr empty, code 0. The node-file carrier with the stat row: no-COI `exit` /
`exitCode: null` (3 runs), COI `exit,tick-in-exit` / 0 (2 runs). Findings filed:
`distribution/no-coi-exit-listener-tick-crash`, `runtime-js/kernel-child-exit-writes-data-loss`,
`distribution/no-coi-exit-microtask-dropped`.

## Round 4 (outside review round 3, 2026-11-29)

Load 3–5, PR #491 head `2123177c0`. The SDK probe key now carries the completion's `worker` and
`error` (the crash text was there all along; round 3's key had dropped it). New programs: the late tick
throws (`-throw`), stats `/` (`-abs`), stats `.` in `try/catch` (`-trycatch`), spins 0 / 1 / 20 ms then
logs (`-spin0`, `-spin1`, `-spin20`); controls `exit-listener-sync-write`, `exit-listener-microtask-stat`,
`exit-listener-microtask-throw`. Node (`node-oracle.sh 100`): every tick program `exit`;
`exit-listener-sync-write` `exit | w=before,sync`; `-microtask-stat` `exit mt stat-ok`; `-microtask-throw`
`exit mt` (exit 1, the error printed).

| program | SDK (5) | `node -e` (5) | Workbench shell (5) | Workbench spawn (5) | isolate (5) |
|---|---|---|---|---|---|
| `tick-in-exit-listener-throw` | `exit`, failed, null, replaced, `WORKER_CRASHED: … Uncaught Error: boom-in-tick` | `exit,tick-in-exit`, 0 | `exit,tick-in-exit` 0 ×3; `Uncaught Error: boom-in-tick`, exit 1 ×2 | 0 ×4; the error, child exit 1 ×1 | `exit,tick-in-exit`, 0 |
| `tick-in-exit-listener-fs` | the same, `… stat '.'` | (round 3) | `exit,tick-in-exit` | the same | (round 3) |
| `tick-in-exit-listener-write` | the same, `… open 'witness.txt'`, w=`before` | — | w=`before,tick` 4, `before` 1 | w=`before` | — |
| `tick-in-exit-listener-abs` | `exit`, exited, 0, retained | `exit,tick-in-exit`, 0 | `exit,tick-in-exit` | the same | — |
| `tick-in-exit-listener-trycatch` | `exit`, exited, 0 | `exit,tick-in-exit` (no branch) | the same | the same | `…,stat-ok` |
| `tick-in-exit-listener-spin0` / `-spin1` / `-spin20` | `exit` ×3, 0 | `after-spin` kept / lost / lost | kept / lost / lost | kept / lost / lost | `-spin20` kept |
| `exit-listener-sync-write` | `exit`, w=`before,sync` | — | w=`before,sync` | `before,sync` at close and 200 ms | `exec` w=`before,sync` |
| `exit-listener-microtask-stat` | `exit`, 0 | — | `exit,mt` (no `stat-ok`) | the same | `exit,mt,stat-ok` |
| `exit-listener-microtask-throw` | `exit`, 0 | — | `exit,mt`, 0 | the same | — |
| `exit-listener-microtask-write` | `exit`, w=`before` | — | w=`before,mt` 4, `before` 1 | w=`before` | (round 3) |
| `exit-in-tick` | `t1,exit,p`, w=`before,p` | (pinned) | w=`before,p` | w=`before` | (round 3) |

`node -e` from `inproc-loop.sh` on `eval-` cases built from these programs as the generator builds them.
