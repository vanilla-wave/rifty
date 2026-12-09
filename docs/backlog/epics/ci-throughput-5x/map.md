# Map — ci-throughput-5x

Agent-owned. Index, not store. Figures: CI analysis 2026-12-05/06 (GitHub Actions
API, window 11-14..12-05), corrected by its critic; "est." = model, not measured.

## Route and its numbers

- Today: 12.6 runner-h/merged PR (CI only; 13.08 with Netlify); full run 170 runner-min p50 (78% browser), wall
  p50 50 min; 5× ≈ 1200 runner-h/day vs ≈ 336 usable at 20 slots (U ≤ 0.7).
- Hours are mostly granularity (what runs when): 63–81%; flakes directly ~19%.
- After the analysis's phase 1 — units 1, 2, 4, 9, 10, 11's no-catch-up rule, 12
  (est.): ~9.5 h/PR at today's pace (10.4 at 5×, plan uncorrected), wall p50 ≤ 25 min.
- Native merge queue (unit 10, ADR-0588; est., recomputed 2026-12-06): the full
  push-to-main run goes for a tree the queue proved — measured 11-29..12-06 `pnpm ci:report`:
  main-push runs 137.5 runner-h / 46 merged PRs ≈ 3.0 h/PR → static + build + scope + gate ≈ 0.13 h/PR;
  a full run ≈ 202 runner-min (196–210, latest attempts of 6 green runs 2026-12-06), of it
  browser ≈ 151, node ≈ 40.
  Endpoint of this route is now the plan's native-MQ variant, corrected ~7.3–8 h/PR → U40 ≈
  0.72–0.79 (est.), over I1's 7.07 at S = 40. Only the train variant (~6–6.6, corrected)
  met I1 at S = 40; at S = 20 no variant closes. Capacity 2026-12-06: quota 180, ≈ 12 jobs
  at once observed. This route cannot close I1 by S alone; capacity is out of scope by the
  user 2026-12-06: the 5× criterion stays open until a separate capacity task (goal Decisions).
- Non-PR reds: 20% → ≤ 3% target after determinism + product (R5) fixes.

## Manager decisions (reversible — not the user's; the user may overturn)

Only choices the summary the user approved does not make (goal Decisions).

- M1. `pnpm pr:check` stays; default = the static stage, also run by a versioned
  pre-push hook; test lanes on demand, not DoD; its auto isolated rerun goes.
- M2. Retired 2026-12-06: the repo moved to the org `rifty-labs`; GitHub's native merge
  queue (unit 10, ADR-0588) is the candidate route, no own train.
- M3. The oracle ratchet blocks new violations from day one; existing ones pinned.
- M4. The summary's «без догоняющих merge» gets one exception: a merge that brings
  the `main` fix closing a non-PR red's flake-sentry issue (a PR run's red: the PR waits
  for it; a queue red is enqueued again at once, flake-incidents §A queue red) —
  without it such a PR has no allowed path once `ci:rerun` refuses or its re-run reds.
- M6. A `ci:rerun` attempt (attempt 2 re-running only the job its journal marker names) is
  the re-run the user allowed (goal Decisions), not an unjustified re-roll: `audit.mjs`
  counts it apart and the report prints that count on its own I5 line every time; a re-run
  without the marker and a re-push without a fix stay I5 signals. I5's goal text unchanged.
- M7. `ci:rerun`'s reading of «одна джоба»: one re-run per run (attempt 1 only), refused
  when the run has more than one red job or the red has no failing test id (`unclassified`)
  — such a red goes to the manager with its signature; no hand re-run.
- M8. Unit 5: the substitutes' packuments (esbuild-wasm, lightningcss-wasm,
  @rollup/wasm-node, @napi-rs/lzma-linux-x64-gnu) pass live by a committed allowlist — the
  product picks a substitute's version by its packument. Kill: `npm-client/shadow-pin-replay-
  bytes-cold-cache` Q1 (b) (replay may fetch by the lock's recorded acquisition).

## Items

In flight (one PR each):

1. `t3/local-gate-static` (#535) — static `pr:check` default + `.githooks/pre-push`, local
   vitest worker cap, no auto rerun, DoD, `/tmp/rifty-heavy.lock` for measurements
   only (M1). Its worker cap answers the cap part
   of `process-meta/pr-check-vitest-resource-starvation` (its telemetry stays). → I1, I5
2. `t3/ci-stages` (#531) — red static stops heavy lanes with `CI gate` red; Chromium-only
   CI install, loud on failure; e2e report always + retry count (counting week);
   Netlify off draft/docs-only. → I1, I5
3. `t3/test-oracles-ratchet` (#534) — `tools/checks/test-oracles.mjs`: sleep-as-sync,
   clock/RSS/heap asserted without ≥ 2× margin, race lists without Node invariant,
   in-test retry (M3). Its pin list = conversion scope of 6, 14, 18. → I5
4. `t3/harness-races` (#530) — shadow-recipe `cache:put` order
   (`npm-client/installer-shadow-cache-put-order-flake`), git stdin `EPIPE`; RED
   first. → I2
5. `t3/registry-lock-gate` (#574, its ADR "Gate lanes install from committed lockfiles; no
   stored registry answers"; replaces #538 and its draft ADR, being closed) — each gate lane
   installs from committed lockfiles through one `/npm-registry` route
   (`RIFTY_REGISTRY=lock|live`, CI without a mode refuses to start); only tarballs a lock
   names are fetched, integrity-checked at lane start; a committed 4-name metadata allowlist
   is the live residue (M8); any other registry request is a 410 naming the key and the
   test; nothing stored but lockfiles (user 2026-12-06, goal Decisions). Lanes convert one
   PR at a time: browser-unit + no-coi, then prod + hosted with preset lock supply, then
   nightly, then e2e + Node lanes. → I2
6. `t3/isolate-host-physics-seam` (#533) — AGENTS.md §Fidelity rule + OS-boundary seam,
   ≥ 1 real row per property at ≥ 2× margin kept in the blocking gate; first files: pool-admission, sandbox-faults, limits, pool-template-faults,
   pool-faults. `limits` memoryLimitMb is «примерно X» (user 2026-12-06): watched, never
   pinned — this item's next PR. → I2, I5
7. `t3/ci-throughput-epic` — this goal/map. —
19. `t3/near-timeout-rows` (#577) — companion-producer rows: declared 12 s hang guard ≥ 2× CI max (the 5000 ms default timed out under load); I5 diff audit reads a timeout added over the default; class measured (rows > ½ timeout, rows green past it) → `tests-within-2x-of-timeout`; CPU model printed per test job (3 VM classes, ≈ ×1.45 apart); the rule's parametrised-call gap → `toolchain-build/diff-audit-added-bound-reads-ast`. → I2, I5
20. `t3/ci-rerun-incident` — `pnpm ci:rerun` (`tools/ci/src/rerun.mjs`): the user's bounded
    re-run (goal Decisions) — one red test job of the head's newest run, once per run, the
    run's only red, each failing id's open flake-sentry issue recording that job, first seen
    ≤ 48 h ago on another branch; journal comment first; closes nothing. Rules:
    `flake-incidents.md` §The one re-run. An `unclassified` red (no failing id: lost runner,
    OOM) is refused — its lane-wide signature proves nothing about this red — and follows
    the manager's route. → I1, I5

21. `t3/isolate-host-lane-wall` — the queue candidate's last job was `unit-and-conformance (isolate-host)`
    (907–1428 s; 10 of 12 candidates). vitest started its files by size, so exit-differential (722 s on
    7763) started at ~+660 s and the lane averaged 2.3 of 3 workers. Fix: start files longest first
    (root sequencer, the lane's recorded durations) and 2 LPT shards, with `CI gate` requiring both
    (est. 7763 job ≈ 1420 → 845 s). The floor is still exit-differential, which runs its Node oracle
    and rifty serially per row: `t3/exit-differential-concurrent`. → I3
    `t3/exit-differential-concurrent`: exit-differential split into 4 files by cell family (7763 jobs
    601/619 s, was 803); notices judge growth only (a record past 2× low, e.g. the parts' 1.2–1.3× or
    sandbox-template-layer's bimodal 39/136 s, says nothing); stale durations are `CI gate` notices, never red (one sample per VM class;
    they only balance; membership is checkTestIds') — units without a record, records no shard ran,
    units past 2× and 60 s.

22. `t3/candidate-critical-path` — candidate 47851003515 (main 5ae0ee6b5): 1217 s, lanes waited
    for `lint-and-typecheck` (+226 s, its full-blob checkout 91 s); last job `e2e-chromium (packed)`
    979 s on 7763, whose budgets step rebuilt + repacked (124 s) what the consumer step had built.
    Fix: lint checkout `blob:none` (test-oracles fetches a base blob on demand); one build + pack
    for both packed proofs, each its own install and verdict; durations recorded from that
    candidate, `CI gate` notes shrink (about 0.7: between 0.78 class spread and 0.64 streams-scenario)
    and growth (about ×1.43: between 1.28 and 1.56), both 60 s; gate download bounded 5 min
    (`toolchain-build/ci-test-jobs-no-timeout`). Est. 7763 ≈ 1217 → ~1005 s; next last:
    browser-unit (streams-scenario 772 s, one file). → I3

23. `t3/candidate-lanes-early` — after 22, candidate ≈ 16.8 min: lanes still start after the static
    stage, which the candidate's PR already passed (0 static reds of 45 candidates). Fix: on
    `merge_group` the static steps run as `static-queue` beside the lanes (one anchor definition),
    `CI gate` requires the job its event runs; trade-off: a static red ejects at ≈ 14.6 min, not
    ≈ 2.5 — `pnpm ci:report` counts them, revisit at 2 a week (ADR-0323 2026-12-07). streams-scenario
    split into 3 files by row family (same 37 ids): after #644 it is 638–751 s on 9V74 vs
    node-file-parity 606–632 s (5 candidates 47934397538…47947592442), so the browser-unit floor
    moves to node-file-parity. After #645 (candidate 47966679294, 15.9 min: lint ends 116 s, packed
    547 s, last browser-unit (2) with streams 704 s): ≈ 106 s + ≈ 50–120 s → est. ≈ 12.7–13.7 min;
    next floor: browser-unit's total (≈ 648 s / shard) and no-coi (1). → I3

Next, in order (each its own item when started):

8. **Acceptance carrier** (README §FIT 5 first unit: precedes every unit not yet in
   flight; measures 1–6 after the fact): `tools/ci/` throughput report — I1–I5 from
   the Actions API with the goal's method: I2's re-execution as the last step of each
   test job, browser and node (only its failing test ids, retries 0, verdict unchanged; fault tests
   for cancel, step failure, no ids), I5's audit of merged diffs and re-rolls;
   RED on today's main. → all
9. `ci.yml` shards: browser-unit 5 and no-coi 2 (LPT by recorded durations), e2e
   light 8 → 4–5, packed consumer apart, prod + hosted one job, node-isolate its own
   job; executed test-ids = `--list` checked by `CI gate`; Vite re-optimize reload
   = hard error; dry run 10/10 on one SHA first (trap fix-flake-before-parallelizing).
   → I1, I3
10. `t3/merge-queue` (ADR-0588) — native merge queue: PR runs static + build + node (their
    gate admits to the queue); browser lanes once per candidate in `merge_group` (one PR per
    candidate, build concurrency 1); a push to main whose SHA a green `merge_group` run
    proved skips node + browser; a docs-only candidate (queue base..head) → static.
    flake-sentry and `ci:report` read `merge_group` (ejections by cause). Docs-only stays
    exposed to `toolchain-build/ci-scope-doc-inputs-skip-tests`, now for candidates too;
    the first queued PR is the observable proof. → I1, I3, I4
11. Draft rounds / candidate (goal Decisions): rounds = static + node, browser once
    on ready, a push to a ready PR returns it to draft, opt-in `probe.yml`; no
    main→branch catch-up merge without a conflict, except M4; ADR-0323 amendment;
    skills. → I1, I3
12. flake-sentry (issue per non-PR red signature) + revert rule (a PR
    whose new test flakes, < 72 h old, unfixed in 24 h, is reverted; MTTR ≤ 2 h);
    rewrites the rerun advice in `traps.md` ci-cancelled-vs-timeout and
    ci-draft-light-run (and the latter's stale "ruleset disabled"). → I2, I5
13. `t3/playwright-gate-retries-zero` (#672) — e2e `retries` 2 → 0 (prod 1 → 0, gate and nightly) after the counting week (30 candidates, 0 passed only on retry); `trace: retain-on-failure` (local: ≈ +10–20% e2e test time, n=2; watched: the first queue candidates' e2e shard times vs `test-durations.json`); `check:test-oracles` refuses runner retries (the I5 audit's rule). Unreachable since, kept: one test id twice in a shard's attempts (`run-shard.mjs` `executed` dedupe, reporter comment; `shard-plan.mjs` «summed, retries included» sums one) — only `--repeat-each`, which no lane uses. → I5
14. Declared-race rows → Node invariant with parity reference, or a product fix; from 3's pin
    list. → I5 Done before: #614 (work queued at `exit()`: node-file COI `next-tick-exit-in-tick`,
    parity row 18 under `node -e`), `t3/fatal-queued-timer` (`nodeFileRacy.fatal-with-queued-timer`,
    product fix: a dying process runs no due timer), #635 (`nodeFileRacy` gone). #637: git
    read-failure and workbench install-stamp assert the determined value; file-signal-too-late
    `sibling-*` and COI `worker-error-terminate-race`/`-thread-listeners` assert Node's invariant on
    live Node and rifty, rifty pinned; stream `RACES` keep Node's variance, rifty pinned
    (`write-close`/`win-4` by call order, `read-vs-timer` by its loop-phase gap); `destroy-timers`
    gone (FIFO timers). Today the detector finds 11: isolate pool-faults timeout|memory (#633), the
    one race left, and 10 static value lists, not races (`toolchain-build/test-oracles-race-value-sets`).
15. Count-based perf rows proven by mutation (#397 O(N²) relay must red); only then
    wall-clock thresholds (`opfs-parallel-drain`, `child-fs`) leave the blocking
    gate for a trend lane (PB-6, `perf/reference/speed-benchmarks.md`). → I2
16. Registry nightly live (user 2026-12-06, goal Decisions: no stored snapshots, «каждую
    ночь npm vs мы»): a nightly workflow on `main` runs unit 5's lanes live, without the
    test-supplied locks — fresh resolution, presets as a user gets them, the 3
    resolution-subject tests, native oracles. Its red blocks no merge (manager, unit 5's
    route): flake-sentry issues, plus compat ⚠️ and a backlog item when the drift is real.
    Lands before unit 5's e2e conversion PR; `t3/registry-nightly-live`. → I2
17. Nightly: non-blocking stress lane (finds R5) + perf trend; reports, not a gate. → I2
    `.github/workflows/nightly.yml` exists (PR #576: job `isolate-host-edges`, README's measured
    edges); lanes join it as jobs. Gap: its red reaches no agent — flake-sentry files only `CI`'s
    pull_request/push test-lane reds (`tools/ci/src/model.mjs` gating, `log-reader.mjs` test ids). To take
    it: `workflow_run` on `nightly` too; its scheduled runs on main as non-PR reds by definition; a
    signature for a red that is no test id (job + first failing line, e.g. a drift row). Until then a
    red nightly run is the signal.
18. Remaining isolate-host files from 3's pin list; author of 6. → I2, I5

Product bugs load reveals (R5), owned in their areas → I2:

- `kernel/coi-page-wasm-out-of-memory-after-many-children` (C3, 6 jobs)
- `playground/vite-build-rolldown-wasi-hang` (C4, 5 jobs; new)
- ~~`kernel/vite-build-kernel-worker-outlives-exit`~~ (found moving #565's row to Vite 8.4.1, PR #671): fixed
  (`t3/vite-build-worker-retire`, ADR-0548 Correction 2026-12-09) — rolldown's `'exit'` listener ended its threads
  just before the realm ended; containment runs 8.4.1
- ~~`runtime-js/captured-rejection-push-row-timing-flake`~~ (node-events-rows, 4 jobs): fixed, #553 — the row's
  print timer raced the late `unhandledRejection`; the class's other rows: `runtime-js/node-eval-unhandled-rejection-timing`
- ~~`runtime-js/worker-natural-exit-message-lost`~~ (C7): fixed, #649 (`t3/worker-error-before-exit`) — the Worker's
  exit message beat the control port and the terminal closed it with frames queued; the thread's `'error'` was
  lost the same way
- `distribution/isolate-host-unhandled-rejection-lost-to-gc` (async-wasm `.then(throw)` rows; isolated-vm#589,
  declared; user 2026-12-06: split the tests, no fork, no upstream PR — `t3/rejection-rows-hold-promise`)
- next-tick exit-listener races: `runtime-js/next-tick-order-as-node`,
  `distribution/no-coi-exit-listener-tick-crash`; with 14. #614 closed: in kernel children (COI
  Workbench, `node -e`) `exit()` never returns, so work queued before it does not run. Stays: no-COI,
  isolate, `-p` with a promise value, fatals, and a kernel child that ever created a nested Worker
  (it unwinds: ADR-0548) — `runtime-js/node-eval-work-queued-at-exit-runs`

Clocks in guest programs (3 does not see code in strings) → I2:

- a timer's distance as the printed outcome in parity case programs: triaged 2026-12-07 (#623,
  #626): 77 programs read, 17 faults rewritten by cause, 60 harmless (#626's body lists each).
  Fixed earlier: `fs-signal-too-late-*` callback row. Open: nothing reds a new one —
  `toolchain-build/test-oracles-guest-timer-distance`.

Related, not this goal's: `toolchain-build/playwright-ubuntu-26-runner-image` (runner
image is a lane input; drift = a non-PR class).

## Open questions

- Pro + own train (summary §План 3 «≥ 40 slots mandatory»): out of scope by the user
  2026-12-06; separate tasks. Moot for the train since the org move (M2 retired).
- Merge queue (ADR-0588) — owner: agent: build concurrency 1 caps merges at ≈ 1440 / W
  per day (W ≈ 50 min candidate wall → ≈ 28/day; 5× needs 95) — raise to 2 once ≥ ≈ 50
  jobs run at once (two candidates ≈ 2 × 22 jobs + review rounds); batching (> 1 PR per
  candidate) saves a full run per extra PR but a red no longer names its PR — not
  built; flake-sentry's base for a candidate is `main`'s tip at its creation, right only
  at concurrency 1 (raise ⇒ use the candidate's first parent); a re-enqueue without a
  change is no I5 signal (goal Decisions 2026-12-08; the report counts it apart).
- Merge queue (ADR-0588): a PR a red not from its diff ejected — answered by the user
  2026-12-08: «давай не устраивать бюрократии и сливать ПРы если красное не по их вине».
  The agent that enqueued it reads the log first-hand, enqueues it again at once at the
  same head, sees the red has a record (its flake-sentry issue, else one filed by hand) and
  assigns the root fix apart; no hold (`docs/process/rules/flake-incidents.md` §A queue
  red). `ci:rerun` still refuses a `merge_group` run: a re-run of the candidate's job merges
  nothing.
- Automatic route (in-job re-execution verdict, automatic re-enqueue, an owner thread per
  incident, an alarm when flake-sentry fails) — not built, user 2026-12-08: «давай пока не
  строить систему. Считаем у каждого теста есть агент … который ведет его до мержа. Поживем
  так и посмотрим как оно. Опыт конечно подсказывает что надо будет строить более сложную
  систему слежения за здоровьем теста.» Evidence of where the hand route fails: issue #674.
- Agent-session RAM at 5×: out of scope by the user 2026-12-06; separate tasks.
- A non-PR red with no removable input and no failing test id (runner lost, OOM, GitHub
  outage: `unclassified`, e.g. #569–#571) — `ci:rerun` refuses it (M7), a hand re-run or an
  empty push is an I5 signal, and no fix reaches `main` to end the hold: the PR waits. The
  user's 2026-12-06 answer bounds the re-run to an open incident; it does not name this case.
  A queue red of this kind: answered 2026-12-08 (above, enqueue again). A PR run's: what may
  such a PR do? — owner: user — the user's answer.
- Goal I2 clause 2 counts as non-PR evidence a red of another branch carrying the same change (a recreated branch) or a second PR breaking the same test (a freshness check): flake-sentry files such a PR-caused red as `flake:` (rules step 1 still fixes it first). Narrow the clause? — owner: user — the user's answer.
  Evidence (sentry-housekeeping triage, 2026-12-07; filing is per failing id, each on its own
  red elsewhere): narrowed to "another PR branch's red is no evidence", the sentry would not
  have filed #593, #606–#609 (#588 and #605 each broke the same `pr-check.test.ts` rows by their
  own diff), #567 (probe branches with one `ci.yml` edit), #566 (one test id spans every no-COI
  case: PRs' own pin changes count for each other) and probably #568 (its evidence run aged out);
  it would have lost #547, a real flake (fixed by #524) red on four independent PR branches and
  never on `main`.
- Admission of added/changed test files (K× runs, unanimous) — owner: agent —
  needed only if new-test flake incidents persist 14 days after 3 + 12.
- Account-wide pool: other repos of the account share S, unmeasured — owner: agent
  — unit 8 adds per-repo concurrency.
- Measured candidate, not built (#577 author, 81 `run` jobs): the unit/isolate-host split costs
  ≈ +5 runner-min per run (+17%, 30.1 → 35.3) for ≈ 27 → 18 min wall; one shard plan over unit
  and isolate-host files together would win it back — owner: undecided.

## Out of scope

- Retries (test and job) beyond `ci:rerun`'s one (unit 20), quorum of N runs,
  raised budgets, quarantine (Outcome, I5, summary §Не делаем).
- Verdict cache keyed by input hash: ≈ 7% of hours for the largest fidelity risk.
- `vitest --changed` / `--only-changed` selection: a heuristic, 4–12% gain.
- Self-hosted runners on the public repo; spot runners in the gate.
- A test-seconds ratchet: presses on DoD acceptance proofs.
- Browser `workers > 1` and silence-based product deadlines as a 5× precondition
  (separate refine + ADR if wanted).
