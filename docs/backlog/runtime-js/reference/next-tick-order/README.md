# nextTick order probes (2026-11-29)

Evidence for `docs/backlog/runtime-js/next-tick-order-as-node.md`. Throwaway: deleted with the item. Checkout
main `41e7d5af3`, Linux x64 (20 cores, shared: load average next to each run), Node v24.16.0,
Chromium 148.0.7778.96 (Playwright 1.60) and 108.0.5359.29 (Playwright 1.28.1 build 1033, `executablePath`).
The committed carriers take their programs from `tests/browser-unit/fixtures/next-tick-order-programs.ts`;
`programs/` here is the probe set (plus rows not committed: `before-exit`, `throwing-tick`,
`unhandled-rejection`, `replaced-promise`, `bench`; `in-worker` / `in-child` are committed in the
fixture's own form). Every file here backs a table cell, a cost or a ceiling line below.

## Rerun (repo root, `export PATH=<node v24.16.0>/bin:$PATH`, `R=docs/backlog/runtime-js/reference/next-tick-order`)

- Node column: `$R/node-oracle.sh 300 [program…]`; under load:
  `flock /tmp/rifty-heavy.lock $R/node-oracle-load.sh`.
- In-process D / E: `node $R/gen-parity-probes.mjs $PWD && $R/inproc-loop.sh $PWD 5 [cjs-<p> | eval-<p> …]`,
  then delete `tools/node-parity-runner/cases/zz-ntprobe/`.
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
| `programs/*.cjs`, `esm-top.mjs` | one program each; prints its log at `'exit'` |
| `node-oracle.sh N` | each program N times under `node`; distinct lines with counts. 300 runs, load 3.5–5.1 |
| `node-oracle-load.sh` | 16 copies × 19 runs (304) beside 8 CPU burners, under `flock /tmp/rifty-heavy.lock`; load 10–31 |
| `gen-parity-probes.mjs REPO` + `inproc-loop.sh REPO N` + `inproc-probe.ts` | the parity runner's rifty side only, one generated case per program, a fresh runner process per run: `cjs-*` = default in-process mode, `eval-*` = `kind: 'node-cli-eval'` (kernel Worker, production install). 5 runs, load 4.5–5.1 |
| `isolate-probe.mts REPO N` | `runCode(source)` and a sandbox's `exec('main.cjs')`, after `pnpm --dir packages/isolate-host build`. 30 runs, load 5 |
| `workbench-probe.spec.ts` | copied to `tests/browser-unit/`; `node nt/<file>` from the COI Workbench shell. 10 runs, load 4–6 |
| `sdk-probe.spec.ts` | copied to `tests/no-coi/`; `project.run('node <file>')` in one no-COI SDK sandbox, Worker/child rows last. 10 runs |
| `chromium-hook-probe.mjs [chrome]` | a dedicated Worker, no rifty: from a promise job, every scheduling primitive beside a 20-link `await` chain, a timer already due, a port message posted before and a message from the page queued before; when `unhandledrejection` arrives; cost of one hop (10 000 sequential) |
| `proto/proto.cjs`, `proto/run.cjs` | candidate B emulated in guest code over the browser hosts (`NT_PROTO=1` in both specs) |
| `proto/isolate-reentry.cjs` | candidate B's isolate half on bare isolated-vm 7.0.2: callback scope + host re-entry, `applySync` vs `apply` |
| `postTask-starve-probe.mjs [chrome]` | (from the fresh review) a 100 000-hop user-blocking `postTask` chain against a due timer, a port message and a page message |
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
  `imm,timer` exit 1.
- `unhandled-rejection` under `node -e` (E): `t,p,imm,ur:x,tu,pu` 5/5 (06:48, load 4.5–5, beside the
  Node oracle loop), `t,p,ur:x,tu,pu,imm` 10/10 (07:10, load 6) and in the carrier's batch run.
