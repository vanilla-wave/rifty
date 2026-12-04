# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

- `check:internal-hosts` (pr:check + CI `lint-and-typecheck`, docs-only diffs too): no tracked byte — `.gz`/`.tgz` decompressed — names a denied internal token (DNS label, mirror query key), also right after a JSON escape letter or an ANSI code; tokens listed as length + sha256, failures print path, line and digest prefix only (ADR-0583). `check:lockfile-registry` has no exemption list any more (the 19 rows are gone with the bytes they covered) and its refusals carry no bytes of the scanned content (no value, key, embedded-carrier name or parser quote): tracked path, embedded-lock ordinal, line in the decoded file (a JSON syntax error's too) and a sha256 prefix of the refused value.
- Release: a `v*` tag no longer versions or publishes `@riftydev/isolate-host` / `@riftydev/isolate-guest` (manual draft channel until the isolate goal is release-ready); `setup-trusted-publishers.sh` takes the same set; `tools/checks/release-set.test.ts` fails on a drifted copy of the release filter.
- `pr:check` runs in stages, cheapest first — static (lint, typecheck, the drift/static checks; ≈ 45 s) → build (both builds, then the lanes that read `dist`, packed files or the generated `apps/playground/public/sw.js`: `check:es-floor`, `check:third-party-notices`, `check:esbuild-legacy-retirement`, `check:arch`, `check:sync-sha256-cores`, `backlog:check`) → test (`test:run`, `test:parity`). A red stage runs to its end, then stops the gate; later lanes print as not run. A lint red shows in ~80 s, not after builds and tests (2026-11-29: 4 static-lane reds took 19–49 min). Static lanes read no build output (fs-hook probe), bar `check:lockfile-registry` scanning the rebuilt `packages/ts-language-service/vendor/lib-bundle.json` (no lock markers in it).
- Changelog fragments: a PR writes its entries to `<pkg dir>/changes/<slug>.md` (root `changes/` for this file; slug = branch name, `t3/` dropped, `/` → `-`) instead of editing `CHANGELOG.md`, so parallel PRs no longer conflict on the Unreleased line. `pnpm changes:fold` moves them into each CHANGELOG, newest merge first, and deletes them, refusing anything under `changes/` but flat `*.md` files; the release folds before tagging and `release.yml` fails on an unfolded fragment. Fragments count as documentation for the CI change scope (`ci-change-scope.mjs`).
- Parity: physical-worker cases (`process/exit-lifecycle-child`, `worker_threads/exec-argv-startup`) no longer red at the runner's 10 s drain cap under load (7 reports in 5 days, 1 CI). The cap timed every sequential child (0.7–1.7 s of harness Worker startup each), not the drain; the `N active ref(s)` were the in-flight child's. It now reads a clock that stands still while any constructed child is alive, and the 30 s case deadline is now an inactivity deadline, restarted by the first `expectedPhysicalWorkers` child constructions/exits only (≤ 2·N + 1 deadlines); its text names the last declared progress. Costs: a child that exits within 30 s is green; more in the header of `case-bounds.ts`. `createMessageChannel` is refused on these kinds. Harness only; product cap unchanged.
- `check:es-floor` sees a listed post-ES2022 builtin reached by name: a call whose arguments hold its receiver and its key as a string (`nativeGetter(ArrayBuffer.prototype, 'detached')`, `Object.getOwnPropertyDescriptor`, `Reflect.get`, `Reflect.get(globalThis, 'Iterator')`; literal, plain template or a never-reassigned const). Admitted only for `Object.getOwnPropertyDescriptor`/`Reflect.getOwnPropertyDescriptor`/`Reflect.get` bound to a never-reassigned name whose every use sits under its presence check (`!== undefined`/`void 0`, `!= null`, `typeof … === 'function'`); a wrapper may throw on absence, so it never qualifies. A receiver from `Object/Reflect.getPrototypeOf(<TypedArray>.prototype)` is `%TypedArray%.prototype`; a key in a once-assigned `var`/`let` (bundled top-level `const`) counts; the presence read must be `?.`-chained (`.value` on an absent descriptor throws first); presence tests (`Object.hasOwn`, `Reflect.has`, `hasOwnProperty`/`propertyIsEnumerable`) and `console.*` are not reads. Limits in the check's header. Found by the Chromium 108 Workbench owner boot (`ArrayBuffer.prototype.detached`, Chrome 114).
- `check:lockfile-registry` (pr:check + CI `lint-and-typecheck`, docs-only diffs too): every lock in tracked files — `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock`, and locks embedded in `.json`/`.json.gz` at any depth (an object or string with `lockfileVersion`, or a value under a lockfile-named key) — addresses only `https://registry.npmjs.org/`, loopback or `.test` — each address value parsed whole by WHATWG `URL`; git dependencies (incl. scp form, pnpm `gitHosted`, berry `.git#commit=`), yarn v1's default `registry.yarnpkg.com` (fix via `.yarnrc`), unreadable address values, text locks in a notation the package manager does not write, and unparseable `.json` with lock markers refused. Red names carrier, line count, host. 19 frozen files (14 bench corpus seeds, 5 evidence archives) are declared sha256-pinned exemptions.
- CI: `browser-unit-chromium` and `no-coi-chromium` each run as two matrix parts, `suite` and `streams-carrier` (the node-streams goal carrier specs `tests/{browser-unit,no-coi}/streams-scenario.spec.ts`, a fresh Workbench or sandbox per case), so the carrier's minutes ride a second runner instead of the suite's; `CI gate` needs both parts. Local: `pnpm test:browser-unit tests/browser-unit/streams-scenario.spec.ts`, `pnpm test:no-coi tests/no-coi/streams-scenario.spec.ts`.
- `check:esbuild-legacy-retirement`: the TypeScript worker pin covers its body — everything after the leading `./chunk-HASH.js` imports, built sibling hashes zeroed; the header may hold only esbuild-form import lines of built chunks, at most 2048 bytes (3× the largest of 249 built workers, 682 bytes). ADR-0391 correction, user «ок»; `chunk-EMDIREKY.js` stays whole-file. A runtime edit no longer re-pins it; compiler version, injected code, body size, a non-esbuild header line, an unbuilt sibling or a header over 2048 bytes stay red (unit + real-build mutants in PR #447). Price: linkage is not pinned — which built siblings the worker imports, in what order, with which bindings (the old pin fixed it transitively via chunk hashes); those siblings meet only their own checks. A red worker prints the new pin, except for a leading import outside the admitted form: that is named, with no pin to copy. Since 2026-11-21 the old exact pin cost 48 re-pin commits on 26 PRs and 11 merge conflicts.
- CI: draft PRs run only `Change scope`, `lint-and-typecheck`, `CI gate`; `unit-and-conformance`, `e2e-chromium`, `browser-unit-chromium`, `no-coi-chromium` run once the PR is ready (`ready_for_review`) and on every ready-PR push. A code-affecting draft's `CI gate` is red ("draft PR: heavy lanes withheld"), never skipped/green; push/merge_group unchanged (ADR-0323 correction). Draft runs were 60% of PR runs, 428 heavy-lane runner-hours (2026-11-16…24).

- CI: a new push to a PR cancels that PR's unfinished `CI` run (`concurrency` per PR, `cancel-in-progress`); push/merge_group runs never cancel. `CI gate` runs on `!cancelled()` instead of `always()`, so in a cancelled run it never starts and takes no runner (conclusion `cancelled`, not `skipped`); a failed or timed-out job still reds it (ADR-0323 correction). Superseded PR runs were 58% of PR runner time (2026-11-16…24).

- Process cut to bare (2026-11-22, from the bare-vs-canon-v2 bench: 3 goals × 2 arms × 2 attempts, Sol 6.1 — equal judged quality on 2 goals, 1.5–4.7× the agent time and 30–40% of the diff in records under the canon; its one win, the vitest watch fork, came from one sentence the canon had been tuned on). Overturned: `docs/process/README.md` (stages PICKUP/Contract+RED/IMPLEMENT/Final+GREEN/RECHART/CLOSE, rule ids `REV`/`RDY`/`STOP`/`DEC`/`PR`), `docs/process/rehearsals.md`, the review verdict JSON + `tools/review`, `check:pass-binding`, `check:contract-drift`, `ledger.md` as a required goal file, the ADR/backlog decision checklist, skills `rifty-goal`/`rifty-review`/`rifty-fix`. Kept: Fidelity + two named rules (replacing behavior Node performs and rifty already delivers with a throw is a fake; a goal conflict is the user's call), goal write-up (`rifty-refine`, `rifty-to-backlog`, FIT — now `docs/backlog/README.md` §Epic fit / §Scope authority), `backlog:check` (ledger no longer required), merge only on green PR CI, confirm-first, traps, fault classes, every product gate. ADR criterion is now one line: an important decision with non-obvious trade-offs. Old records keep their rule ids and verdict files as history.

- `check:es-floor` admits `union` called on `this` (pi-schema 1.6.0's compiler method, never `Set.prototype.union`); a Set or other receiver still fails (test added).

- Root dev `ws` 8.18.3 → 8.23.0: pi-ai 1.6.0's openai 7.59 peers `ws@^8.21.0`; the packed agent host's npm install failed `ETARGET` without it.

- Add manual `rifty-manager` skill: threads do the work, the chat leads each PR through an outside `cross-review` to merge. While invoked it overrides three process defaults: the author thread hands back before CLOSE (§Route "never return control between stages"), a user fork merges on the manager's recorded reversible default (`STOP-1` "nothing closes on it"), and posts to other repos join `DEC-3` confirm-first.

- Parity: `npmTreeFiles` mounts original npm trees (npm-authored lock + SRI-checked registry tarballs, system `tar`) as case files; real readable-stream 2.3.8/3.6.2/4.7.0 (+ through2) cases under `cases/stream/readable-stream-v*-real`. Fault taxonomy gains the builtin-prototype ↔ guest-override boundary.

- e2e: `cli-report` two-raw-eval-children picks its real-Node oracle ports by probe-binding `::` below Linux's ephemeral range; the pid-derived 40000+ port collided with runner sockets (`EADDRINUSE`, flaky on PR #397 sampling). Blocking 40000–41999 reproduces the old failure; the new pick passes with 6000 ports held.
- Runtime: nested-Worker fs relays forward ADR-0365 head/chunk reads instead of re-reading whole files per chunk — the esbuild-wasm service child (every COI Vite start) read its 14 MB wasm (54 chunks) with 54×54 owner requests (6.9 s local, 31–35 s on CI runners vs 0.65 s one hop; measured on PR #395). Root cause of the `vite-at-root` watched-dev and `esbuild-vite-contract` CI timeouts and of slow e2e Vite boots; draft `kernel/vite-startup-readiness-ci` closed.
- Browser-unit: `opfs-structural-repair` seeds and repair are judged after real settlement (`settleOpfsSetup` / `fence()`), not by the 50 ms report bound kept for the held phases; a slow-but-successful native close (80 ms probe) had failed the seed 8/8 (main run 40251341113). Real seed failures still fail by name. Closes the PR #340 sweep gap (it scoped by `replica-*` filenames).
- Browser-unit: I4 targeted page reads compare small vs Tracker trees in one Worker with warm-up and 21 interleaved >=2 ms batch pairs; the gate is the median per-pair ratio <=2 (was ratio of independent medians, 2/96 CI misses) plus the unchanged <=1 ms absolute bound. An O(n) metadata-walk mutant still fails (~270x).
- e2e: the non-TypeScript Problems test gets an explicit 120 s budget so Playwright's implicit 30 s no longer cuts its declared 90 s Vite readiness wait (re-lands the dropped a1bc2191a hunk).
- CI: every `ci.yml` job and the cross-browser job pin `ubuntu-24.04`; `ubuntu-latest` moved to 26.04, where the locked Playwright 1.60.0 refuses to install Chromium (all browser jobs red in ~25 s; unit's agent-bench lifecycle tests lose their postinstall Chromium). The browser cache key carries the runner image. Move: `backlog/toolchain-build/playwright-ubuntu-26-runner-image`.
- Browser-unit: omit Playwright's SW network instrumentation until Chromium's stopped-target `Network.getResponseBody` crash is fixed upstream (crbug 573662744). Native SW checks, page/DOM tracing and zero retries remain; real HTTP-denial stress regression covers the observer boundary.

- Browser-unit: `opfs-parallel-drain.spec.ts` pending-flush overhead gate takes the median of 5 probe rounds instead of one 200-op window per shape — a single runner stall (~1 ms mean shift ×26 811 calls) had turned main red twice with vfs unchanged (runs 39375394764, 39888233973); a per-flush cost present in every round still fails. Recorded red/green samples in `tools/checks/opfs-drain-overhead.test.ts`; draft `perf/opfs-parallel-drain-load-sensitive-threshold` deleted.
- Close honest-substitution-signals I1–I4 (PR #383); real Vite7 install/type/refusal acceptance and independent Final+GREEN retained in `docs/backlog/npm-client/reference/honest-substitution-signals-final-green.json`.

- Surface substitution ceilings in terminal errors and generated lightningcss compatibility; esbuild declarations resolve from unchanged upstream twin bytes in both tiers.

- Docs: refine + FIT of goal `docs/backlog/epics/esbuild-upstream-twin` — in COI, `esbuild@<range>` runs unmodified upstream esbuild-wasm (any resolved version, declared verified set, esbuild-wasm-on-Node oracle); the COI exact-Vite-7.3.6 gate goes with the generated client (other Vite "⚠️ not verified"); no-COI keeps the generated 0.28.0 client as declared debt. Spike evidence `docs/backlog/npm-client/reference/esbuild-upstream-twin-refine-evidence-2026-10-16.md`; question `shadow-catalog-second-version-per-name` absorbed; draft goal `no-coi-child-processes` seeded; 7 esbuild Node-entry stand-in patch ids reclassified `platform-gap` in the ADR-0384 inventory (`registry-package-adaptations-evidence.md`; gates/errno stay `substitution-environment`, kill = cutover); `honest-substitution-signals` amended (scenario 4 holds in no-COI); discoveries filed (no-COI run state leak, `receiveMessageOnPort`, shell `$?`, `head -NUM`).
- Agent coding comparison lands as text core only (ADR-0532): npm-client accepts SHA-1 lock integrity and installs `npm:` aliases with real-npm parity (ADR-0526/0527); the four-lane `tools/agent-bench` runner, Codex adapter, `core-v1` corpus (four library command judges + the calibrated CSV/notes app judges) and the boundary corpus; eval-v18 result 96 trials / 64 PASS / 32 FAIL classified in `tools/agent-bench/reports/summaries/2026-10-15-eval-v18-corrected/`, booking/expense rows oracle-qualified. The record-observation judge engine behind those two cases is retired with its 22 case versions and 22 campaign manifests (ADR-0535 supersedes 0511/0512/0516/0518–0525): app tasks state their contract in the prompt and are judged by an ordinary test calibrated before freeze. Campaign binaries, historical v1–v17 archives and proof archives are not committed; details come from a fresh run. Findings captured as backlog drafts (ALS across `await`, Svelte HMR blank preview, import-toast timeout, native confirmation in the notes judge).
- Review CLI validates retained verdicts against their reviewed Git contract; changed or retired current documents no longer substitute authority. Missing reviewed history stays explicit.
- Process: `AGENTS.md` §Fidelity "Similar but different must work" replaces "No undeclared adaptation": a claim that needs exact `X@V`, rifty-patched bytes or a narrowed admission is a declared ceiling, not support. An adaptation now also covers narrowed admissions (exact pin, version gate, manifest override), and every adaptation is a ceiling until its kill condition lands (`docs/process/rules/fault-classes.md`). Compat legend: ⚠️ also marks an exact-version ceiling; esbuild, sass-embedded, Vite and vitest rows that hold only at their pinned versions move ✅ → ⚠️ (`sass-compat-matrix.contract.test.ts` follows). Overturns ✅ for exact-pinned claims; ADR-0174 and ADR-0384 carry dated correction lines. The exact starter Vite pins join the adaptation inventory as `platform-gap` debt (`npm-client/vite-7-3-7-from-scratch-esbuild-refusal`); the landing hero and explorer follow the ceiling.
- Browser-unit: `sass-vite-contract.spec.ts` resolves the oracle's npm-lock closure at its locked versions (`serveSassViteOracleRegistry`); a fresh install had picked rollup 4.64.10 (2026-10-18) against the oracle's 4.63.5, the same JS hash change real Node shows. Closes the recurring class (`frozen-assumption` × live-registry resolution) the draft `npm-client/sass-closure-upstream-dependency-drift` recorded; draft deleted.
- Close goal honest-guest-package-adaptations (I1–I3, PR #374): host-async keepalive with exact holds only (ADR-0529; declared gaps → new draft goal `node-fetch-classes-in-guest`, `navigator.locks`), installed Vite CLI from upstream bytes (ADR-0530, the masked stale exit-signal gap fixed in runtime-js), classified adaptation inventory (ADR-0534 declares `NAPI_RS_FORCE_WASI`). Goal docs and the three child contracts removed; record `docs/backlog/runtime-js/reference/guest-package-patches-refine-evidence-2026-10-15.md` §Goal records + child verdicts under `reference/`.
- Close goal project-location-independence (I1–I4, PR #374): the project at `publicProjectRoot` (default `/home/project`) with project-owned `/tmp` and `/home/rifty` (ADR-0531), Vite upstream bytes at every root (ADR-0533, ADR-0433 removed). I4 amended by the user: the Vite 8 dev leg is an edit served after reload. Goal docs and the two child contracts removed; same record.

- Production npm registry route survives the Yandex Cloud outage (ADR-0528): `play.rifty.dev/npm-registry/*` is a same-origin Netlify 200 rewrite to `registry.npmjs.org` (`_redirects` + `netlify.toml`, before the SPA fallback); `VITE_RIFTY_REGISTRY_URL` / `VITE_RIFTY_RESOLVER_URL` leave `netlify.toml` (eddy OFF); deploy smoke targets the deployed origin and the eddy smoke steps are removed. Slower (no CDN tier, 26 s proxy cap), never broken. Restore fork: `docs/backlog/distribution/restore-dedicated-registry-proxy-and-eddy.md`.

- Process: guest-package adaptations carry class + authority + loud anchor (`AGENTS.md` §Fidelity, `docs/process/rules/fault-classes.md` §Guest-package adaptations); a rifty-gap-compensating patch ships only as declared interim debt (linked platform item or ADR + kill condition). Overturns nothing recorded; adds a declaration duty on ADR-0384's inventory, its Decision untouched. Refine evidence: `docs/backlog/runtime-js/reference/guest-package-patches-refine-evidence-2026-10-15.md`.
- Process: one canon file `docs/process/README.md` replaces `rules/{decisions,pr,readiness,review,stops}.md`, `stages/*`, `artifacts/*` and `.claude/workflows/goal-run.js`. Overturned: per-unit `reference/*-contract-red.json` / `*-evidence.md` records (REV-8: one landing verdict per PR, unit verdicts live on the PR); DEC-1 p.4 "new mechanism → ADR" and DEC-2 "new ADR per correction" (now a dated line in the owning ADR); STOP-1 halting a run (the question rides the map and the PR, the run continues); map-ordered RECHART (now the acceptance carrier run picks the next wall); a full local `pr:check` per unit (now diff-scoped, CI runs the full set); REV-10's "sibling sweep" blocker wording (a sweep beyond the cited row is a concern, enforced by `blockers.mjs`); REV-7 Repeat is a blocking authority and a `STOP-3` stall; nothing now asks a mechanism's killed rival candidates to be named.
- Process: one canon file `docs/process/README.md` replaces `rules/{decisions,pr,readiness,review,stops}.md`, `stages/*`, `artifacts/*` and `.claude/workflows/goal-run.js`. Overturned: per-unit `reference/*-contract-red.json` / `*-evidence.md` records (REV-8: one landing verdict per PR, unit verdicts live on the PR); DEC-1 p.4 "new mechanism → ADR" and DEC-2 "new ADR per correction" (now a dated line in the owning ADR); STOP-1 halting a run (the question rides the map and the PR, the run continues); map-ordered RECHART (now the acceptance carrier run picks the next wall); a full local `pr:check` per unit (now diff-scoped, CI runs the full set); REV-10's "sibling sweep" blocker wording (a sweep beyond the cited row is a concern; `blockers.mjs` refuses a blocker without an admissible authority as malformed, never demotes it); REV-7 Repeat is a blocking authority (the `STOP-3` stall stays same authority + same summary); nothing now asks a mechanism's killed rival candidates to be named. The acceptance carrier sits under its lane's expected-failure marker; local `test:parity` also follows `pnpm-lock.yaml`.
- Process: one canon file `docs/process/README.md` replaces `rules/{decisions,pr,readiness,review,stops}.md`, `stages/*`, `artifacts/*` and `.claude/workflows/goal-run.js`. Overturned: per-unit `reference/*-contract-red.json` / `*-evidence.md` records (REV-8: one landing verdict per PR, unit verdicts live on the PR); DEC-1 p.4 "new mechanism → ADR" and DEC-2 "new ADR per correction" (now a dated line in the owning ADR); STOP-1 halting a run (the question rides the map and the PR, the run continues); map-ordered RECHART (now the acceptance carrier run picks the next wall); a full local `pr:check` per unit (now diff-scoped, CI runs the full set); REV-10's "sibling sweep" blocker wording (a sweep beyond the cited row is a concern; `blockers.mjs` refuses a blocker without an admissible authority as malformed, never demotes it); REV-7 Repeat is a blocking authority (the `STOP-3` stall stays same authority + same summary); nothing now asks a mechanism's killed rival candidates to be named. The acceptance carrier sits under its lane's expected-failure marker; local `test:parity` also follows `pnpm-lock.yaml`. Shakedown re-run (13 cells, fails 46 → 34 vs the 09-24 canon) fixed its own backfires: an exit-2 report returns to its reviewer with the report and drops no finding (one home, §Review run); REV-7 Repeat trims the promise before any redesign; a post-CLOSE re-bound verdict names the PR + BASE; a goal without a carrier builds it next; `blockers.mjs` admits `baseline:`/`scenario:` forms only.
- Process: one canon file `docs/process/README.md` replaces `rules/{decisions,pr,readiness,review,stops}.md`, `stages/*`, `artifacts/*` and `.claude/workflows/goal-run.js`. Overturned: per-unit `reference/*-contract-red.json` / `*-evidence.md` records (REV-8: one landing verdict per PR, unit verdicts live on the PR); DEC-1 p.4 "new mechanism → ADR" and DEC-2 "new ADR per correction" (now a dated line in the owning ADR); STOP-1 halting a run (the question rides the map and the PR, the run continues); map-ordered RECHART (now the acceptance carrier run picks the next wall); a full local `pr:check` per unit (now diff-scoped, CI runs the full set); REV-10's "sibling sweep" blocker wording (a sweep beyond the cited row is a concern; `blockers.mjs` refuses a blocker without an admissible authority as malformed, never demotes it); REV-7 Repeat is a blocking authority (the `STOP-3` stall stays same authority + same summary); nothing now asks a mechanism's killed rival candidates to be named. The acceptance carrier sits under its lane's expected-failure marker; local `test:parity` also follows `pnpm-lock.yaml`. Shakedown re-run (13 cells; property fails 46 on the 09-24 canon → 34 at the first pass → ≤ 24 after its backfire fixes; whole-cell passes 1 → 4) fixed its own backfires: an exit-2 report returns to its reviewer with the report and drops no finding (one home, §Review run); REV-7 Repeat redesigns without growth and trims the promise only when a bigger mechanism would be needed; a post-CLOSE re-bound verdict names the PR + BASE; a goal without a carrier builds it next; `blockers.mjs` admits `baseline:`/`scenario:` forms only.
- Process: one canon file `docs/process/README.md` replaces `rules/{decisions,pr,readiness,review,stops}.md`, `stages/*`, `artifacts/*` and `.claude/workflows/goal-run.js`. Overturned: per-unit `reference/*-contract-red.json` / `*-evidence.md` records (REV-8: one landing verdict per PR, unit verdicts live on the PR); DEC-1 p.4 "new mechanism → ADR" and DEC-2 "new ADR per correction" (now a dated line in the owning ADR); STOP-1 halting a run (the question rides the map and the PR, the run continues); map-ordered RECHART (now the acceptance carrier run picks the next wall); a full local `pr:check` per unit (now diff-scoped, CI runs the full set); REV-10's "sibling sweep" blocker wording (a sweep beyond the cited row is a concern; reception decides — a keyword admissibility gate in `blockers.mjs` was dropped after it filtered 1 of 207 real reviewer blockers and stopped no sweep); `STOP-3` stalling on a recurring fault class (real distinct defects kept coming at one boundary in ≥5 units) — REV-7 Repeat is a blocker: redesign without growing the mechanism, else trim the promise; nothing now asks a mechanism's killed rival candidates to be named. A goal without an acceptance carrier builds it next; done waits for `gh pr checks` green at HEAD; an ADR not yet on main is edited in place.

- Codex sees the `rifty-review` skill in its catalog (`allow_implicit_invocation: true`), matching Claude; verified by a fresh read-only `codex exec` listing.

- ES2022 gate: recognize explicitly feature-detected Float16Array through the existing local-guard analysis (ADR-0481); unguarded constructor use/extraction stays red.

- Close goal vitest-run-in-browser (I1–I7, PR #353): `vitest run` for vitest 4.1.11 on Vite 8.0.16 in the browser shell, both pools (`docs/public/compat/vitest.md`). Goal docs and the 13 completed child contracts removed; record `docs/backlog/runtime-js/reference/vitest-run-in-browser-evidence.md` §Goal record + final verdict `vitest-run-in-browser-final-green.json`; child verdicts/evidence stay under `reference/`.
- Compat: `docs/public/compat/vitest.md` (vitest 4.1.11 on Vite 8.0.16, `tests/e2e/vitest-run.spec.ts`) joins the generated README index; `renderReadme` moved from `tools/compat-matrix-generator/cli.js` to `readme.js` (file-size ratchet); `http.md` gains the `http.Agent` ❌ row (ADR-0464).
- Move the `docs/public/compat/fs.md` inventory from `tools/compat-matrix-generator/cli.js` to `fs-matrix.js` (file-size ratchet; generated output unchanged) and add its `statfsSync` ❌ row (ADR-0443).
- Parity runner: the Node oracle child no longer inherits `FORCE_COLOR` (Playwright workers set it), so browser-unit specs comparing against `runInNode` see Node's piped, uncoloured output.
- Keep iOS support explicitly unmeasured; physical-device execution excluded from browser-floor delivery by user scope amendment.

- Retain hosted/prod e2e failure traces and screenshots from test-results in CI.

- Pin the browser-floor workflow actions and restrict its GitHub token to read-only repository contents.

- Publish dated browser/persistence floors and traffic method; add on-demand pinned floor and real-device proof protocol (ADR-0477).

- Manual-only, record-only COI/non-COI browser lanes; WebKit persistent test profiles, build annotations and bounded boundary diagnostics.

- Guard shipped package/playground JavaScript against post-ES2022 syntax and builtins in `pr:check` and CI (ADR-0469).

- e2e: `pickStarter`/`selectPreset`/`resetSandboxThroughUi` open the launcher through one `openLauncher`, and specs touching the App shell after `goto`/`reload` wait `waitForProjectIndex`, instead of 2s/5s deadlines (hosted webpack flake on cold CI runners; closes `toolchain-build/hosted-webpack-launcher-readiness-timeout`).
- Docs: ROADMAP M12 no longer says "AI lives outside rifty" — the agent loop ships as `@riftydev/agent` (ADR-0424, ADR-0436); refine + FIT drafts for the no-COI agent host kit goal from issue #345 (`docs/backlog/epics/no-coi-agent-host-kit`), seven declined-concept rows.

- Add the public `checkSandboxSupport()` browser prerequisite report to `@riftydev/workbench`, and settle its probe teardown against the terminated Worker's OPFS lock (ADR-0437, ADR-0438, ADR-0439). SDK README samples keep gating on `checkCapabilities().sufficient`; the published support assets build from one publishing step the browser suite reuses in a scratch directory.

- Make replica browser fixture setup join native settlement before judging short
  reporting deadlines; retain target timeout and writer-custody assertions.

- Make `@riftydev/agent` release-ready with native callback transport, truthful
  bounded tool outcomes and lockstep package metadata (ADR-0436).

- Process: FIT runs in the refine session for a refined epic — same branch and PR (Invariants, tier, ready); a `draft` goal dir is FIT's input at the next hand-off, never a merge boundary. Seed: PR #333 ended at draft and planned FIT after merge. `rifty-refine` §3.6/§4 (dual Invariants ownership removed), `stages/fit.md`, backlog README §Epic fit/§Report, `rifty-goal` state table (draft goal dir row), `PR-3`, epic template. A user question unanswered at FIT keeps the goal `draft` — `owner: user` fog removed from ready goals (runs stay autonomous; `STOP-4` mid-run fog unchanged): backlog README §Epic fit, epic template, `RDY-6` 4, `fit.md` 3-4, `artifacts/map.md`. Rehearsals re-run on the changed clauses.
- `rifty-review-inline` output opens with the outcomes (`W1…`) one level above the diff; map, findings and Open tie to them — what before how.
- Complete AI agent mode and benchmark goal I1–I8; retain independent reviews, real-host/live evidence and explicit external preview/product follow-ups.
- Add three-lane coding-agent benchmark, live diagnostic artifacts and native project isolation; common form judges accept actual link/input/textarea workflows.
- Add private headless Pi agent package and public-host browser proofs; enforce SDK/agent layer direction (ADR-0424).
- Packed consumer fixture resolves multiple real dependency versions through its existing loopback registry and checks each lockfile resolution against tarball integrity.
- Rebaseline packed client budgets from measured merged main with renewed 50% headroom; remeasure io/compiler leaks and retain independent provenance guards.
- Slim `rifty-review-inline` to the eight axes for user-driven review: drop
  schema mirroring, residual sets, rule-id citations and the dirty-tree
  refusal; add a claim source order and an informal **Take** section.

- Include the esbuild runtime-service-refs patch in generated compatibility inventory (ADR-0421).

- Add manual `rifty-release` skill for GitHub Releases with concise capability and fix bullet lists.

- Snapshot producer acquisition joins the exact install-tree gate contexts; claim/sibling writes remain refused. Legacy reload tests now require explicit recovery; budget tests await real IPC completion.
- Close self-hosted snapshot Workbench I1–I8 after independent composed Vite/native proof; no required residuals. CLOSE now requires proof of accepted transitions on the same real program/state.

- Deliver self-hosted snapshot Workbench I1–I8; published assets/producer, literal snapshot application and preserved saved-state boundaries. Composed completion proof replaces the earlier invalidated closure claim.

- Workbench operation budgets reach existing startup/file/tool/native-IO deadlines; update the exact TypeScript-worker pin only for dependency import hashes (ADR-0410/0391).

- Process: remove the generated App SW879-line pin and exclude only that bundle from source-size measurement (ADR-0016); all handwritten inputs/generator and unrelated public files retain their caps.

- Workbench snapshot-only mode keeps one acquisition owner and local npm replay; declared companion origin/permission shares existing installer authorities, with lower source ratchets (ADR-0398/0399).

- Process: model owned in-process policy/graph projection faults; transport loss/duplication/reorder do not apply to ordinary value calls.

- Workbench snapshot application preserves saved projects; catalog/claim helpers shrink oversized owners and lower their source ratchets (ADR-0394).

- Publish Workbench runtime assets with exact compiler/WASM exceptions in the esbuild-retirement inventory; substituted esbuild bytes remain package-owned (ADR-0390/0391).
- Claude shares `rifty-review-inline` with Codex via a skill symlink, replacing
  the duplicate slash command; `disable-model-invocation: true` enforces manual
  invocation in Claude. Codex keeps `allow_implicit_invocation: false`.

- Physical Node parity workers use the same listener-aware foreground drain as Workbench (ADR-0385).

- Process: replace empty-frontier refinement closure with one `RDY-6` check
  against raw user input, material reachable transitions and decision authority;
  refine/FIT reuse its evidence, Challenge checks omissions, live user choices
  return to the existing interview without another approval stage. Completing
  a write-up now requires a fresh reviewer of the final draft set and raw inputs;
  early premise approval cannot substitute, including for no-fork/factual captures.

- Refine restores research-informed scope choices and a user-facing report before
  implementation. A new direction gets early independent premise critique when
  it can change the user's choice; FIT/PICKUP reuse that evidence. Supersedes
  the 2026-09-07 blanket capture/report wording and adoption-only critique timing;
  factual capture stays light, with no report agent or repeated approval.

- No-COI SDK boot defers compiler/install code and defaults to the documented
  rewrite VM; packed toolchain JS falls from 1,326,387 to 236,199 gzip bytes.

- CI budgets four packed client JS graphs with ≥50% headroom; historical TS/io
  leaks and unaccounted boot imports fail. Local `pr:check` keeps its lanes.

- **Process: one evidence-driven route.** One verdict/validator at review and merge;
  no forced separate PRs or document-lifecycle proof gates. User amendments stay
  in the goal; required discoveries stay in the work; independent checks happen
  at adoption, contract/result proof and disputed blockers. CLOSE resolves
  obligations, not journal lines. Supersedes the PR-4 referee split, ordinary
  verdict format, per-stage drivers and mandatory capture/report critics.

### Changed

- Process cut to the grammar it can keep consistent (2026-09-05, from the 2026-09-04 shakedown of `main` + PR #307: 13 rehearsal cells, 13 fail, ~36 silence steps — `docs/process/rehearsals.md`): every hole was the edge of a closed set (an enumerated ledger grammar, a number gate, an exclusion list, a goal-only container), and each patch added another set. Removed, not added: (1) the rounds budget and its ladder — `RDY-9`, `STOP-2`, `STOP-5`, `STOP-1c`/`STOP-1d`, `rounds:<n>`, the overwritten status lines, `goal-run.js` round arithmetic; with reception (`REV-12`) a pass with no FIX is already exit 0, so a counter could only count stalls, which `STOP-3` names — a stall re-cuts once (`STOP-4`), a stall surviving that makes the unit leave the path as a fog line `owner: user` (the map already holds questions; no `parked:` state, no in-memory set, CLOSE asks it at the latest); (2) the 15-row / 200-line size gate in `backlog:check` and the pickup split "before any review" — `REV-2` already bounds what a reviewer may block on, and the gate only manufactured checkpoint lineages (F ≈ 26 fresh contexts per successor, G cut the one chokepoint §Class-kill says to keep); one intent stays the rule, size a reviewer concern; (3) the tail pass keyed on `band ≥ 5` and the band row itself — the only numeric reader of a number with two definitions; `REV-10` axis 5 grades scope against the contract; (4) the goal directory as the only lifecycle container — a unit runs PICKUP → Contract+RED → IMPLEMENT → Final+GREEN on its own (a standalone item, a fix, four CHANGELOG lines are `review: ordinary` units with their own draft PR at the first commit, `PR-3`), a goal loops it over the map; its PASS lands in the container's journal (goal ledger rechart line, or the unit's `## Decisions` without a goal); (5) the ledger's enumerated line forms — one machine-read line (rechart PASS, `REV-8`), everything else `<date> — <gist>; <link>`; (6) the exclusion lists of `rifty-fix` / `rifty-refine` / `rifty-to-backlog` whose intersection was the void (docs-only edits, "is this mechanism still load-bearing?", an unreproducible red gate had no door); (7) `RDY-2`'s "one fresh context per contract, never two". Kept from #307: `REV-12` reception (FIX/REJECT/NOTE, a finding never becomes a unit on agent authority), "spend never asks", the compile-time trace test in `RDY-3`. Added, minimal: a `re-cut:` after a PASS ends its binding (`REV-8`); on a `proof-only` unit the reviewer grades a mutant-surviving row `missing` and its one review is fresh (`RDY-8`, `REV-4`, `REV-11`); the dedup scan reads `traps.md`; the proof-only product-diff check reuses `classifyAutonomousRunPath` instead of a hand-kept path list. Two fresh-context shakedowns of the cut tree (same suite; 22 then 27 defects, the second's new ones mostly consequences of the first round's patches) drove a second removal wave instead of more patches: `review:` has two values — `checkpoints` for a doc with traced product obligations, `ordinary` for a docs/CI/process/tooling subject and, by construction, for every unit with nothing to trace (a defect fix, a docs change, a CHANGELOG line, a CI rule: no doc is minted, nothing is journaled beyond the PR); `proof-only` is gone (a proof a named mutant survives is a `missing` carrier under `REV-4` as written, a product change inside a proof unit is `REV-1` scope); the ordinary review is one fresh prose review + inline reception + one verify pass, no schema, no `blockers.mjs`, no critic (`checkpoint-run.md` §Ordinary review — the machine verdict refused a unit with zero traced rows); `contract-drift` compares only the graded contract (status + User scenario … Out of scope) — the journal-line regex, the `fork:` check and the `blocked_by` closure special case are deleted, the fork discipline on user-traced rows is review's (`REV-10` axis 3), and a ready flip carries `ready-verdict:` or `review: ordinary`; `blockers.mjs` `REQUIRED_AXES[4]` follows the rubric (`Budget` → `Scope`; every checkpoint would have exited 2) and the test pins the names; a PASS binds through the CI docs-only classifier (`isDocumentationOnlyPath`) instead of a hand-kept exclusion list, so CLOSE exports and ADRs never break it; inside a goal a `STOP-1a` fork takes the same exit as a surviving stall (the unit leaves the path; a frontier empty behind it is where the question is asked; `STOP-1b`/`1e` halt), a unit without a goal stops on a fork and otherwise ends with a report; the `STOP-3` "2nd Contract+RED blocker = the contract is wrong" clause is gone; CLOSE may close short on a user-dropped invariant (`STOP-1e`); `## Parity cases` is required only where an oracle exists; a "keep it" answer to a question draft is a §Declined row at PICKUP; the fresh report subagent runs only for user-facing write-ups; `active-baseline change` (never defined) is gone. A third shakedown (5/13 cells pass whole, from 0/13) found 23 defects, 17 new; fixed: no standalone PASS line (the merged PR is the record), a `re-cut:` never voids the Contract+RED verdict (Final grades the contract as it stands), a unit leaving the path has its commits reverted on the goal branch and its fog line owned like its trace (`owner: user` for `I#`/scenario, `owner: agent` otherwise), the driver merges (`PR-3`, `DEC-3`), `blockers.mjs` drops coverage rows traced only to a rule id (`RDY-3`), the runner retries an invalid verdict once, `test:parity` reds are observed defects too. A child audit of `goal-run.js` against the prose listed 43 divergences (rule text restated in prompts, decisions taken in JS: review path, stall, re-cut count, retry, unblock policy) — the driver is rewritten as a pure sequencer: one exit schema for every stage (`done | pass | left-path | stop | harness`), prompts of the form "run <stage> per <doc>", 241 → 167 lines, nothing decided in JS; the stage docs name their exits, the runner reads stalls from the fix commits in git log (a re-invoked run continues), re-chart debt (no on-disk witness) is gone — RECHART follows the PASS in the same session. A fourth shakedown on that tree: 7/13 cells pass whole (E, F, G with its stall counterfactual newly), 20 defects, 13 new and one-line each — fixed: the driver reads a unit's stage by status first (journal lines are history), `pass` carries the sha for ordinary units too, a failed RECHART is a harness exit, an ordinary-unit stall follows `STOP-3`/`STOP-4` like any other, IMPLEMENT admits a no-doc unit and names the unlanded-red exit, the binding tolerates delete-on-done, a captured defect has one workflow (the fix PR deletes the draft), `blockers.mjs` accepts empty coverage. Left carried: adjudicated residuals never block; any historical `ready-verdict:` satisfies the flip gate; refine cannot decline a question itself. Suite banked in `docs/process/rehearsals.md`. From an outside read of the PR (2026-09-06): a stuck unit's fog line is owned by the `STOP-1` test, not by its trace — `owner: user` only when a named tradeoff or a fork exists, `owner: agent` when an approach failed (the source of a requirement never makes the user the owner of a technical dead end); a REJECT returns only with an executed artifact the ruling did not have (`REV-5`) and goes through reception again — the categorical "never re-raised" could freeze a critic's misread; a `pass`-graded row found broken later goes through reception, never ignored; a discovery outside the unit is repaired at once as its own unit or captured when it waits — capture is for deferring, not a toll; the rehearsal method counts silence as a fail only on machine paths or between conflicting principles — on an agent path a step derivable from one named principle passes, so the suite stops rewarding a rule per case. A fresh adversarial fidelity audit (2026-09-06: can an agent following the letter merge "something like the truth"?) answered no and ranked 12 holes; closed here: an `ordinary` unit's driver may FIX or NOTE on its own authority but a REJECT of a blocker citing a `REV-2` authority needs the fresh critic, and the reviewer's verdict is posted to the PR naming the sha (the ordinary route was self-adjudicated and artifact-free); `check:contract-drift` again refuses a ready flip beside production source without a Contract+RED verdict (`review: ordinary` never flips beside product — the widest door), refuses a dropped `→ I#`/`→ scenario` row without `fork:` (a count, so rewording stays review's), and treats `tools/node-parity-runner/src/**` and `.github/workflows/**` as referees (`PR-4`: the oracle and the lanes never ride as carriers); every checkpoint PASS commits its `verdict.json` + `adjudication.json` under `reference/`; a §Fidelity blocker is rejected only as FALSE with the carrier cited, never STRETCH, and a REJECT naming a product gap is a discovery; HOLDS covers a carrier an executed artifact shows non-discriminating; CLOSE's invariant proof is run by a fresh critic; a `## Parity cases` carrier is a runner case (or a real-Node artifact for browser-only behavior), a hand-typed golden a note; a pass-on-rerun is captured, never a silent flake; `REV-2` names §Fidelity whole and `RDY-8` misclassification. A second fidelity audit re-verified the twelve (1 closed, 10 narrowed, 1 outside the repo) and found six new, one grave and this PR's own: the rule-id filter in `blockers.mjs` matched `ADR-0375`, dropping every ADR-traced Fault-matrix row from the machine verdict — fixed (ADR traces are obligations), and with it: `blockers.mjs` refuses a STRETCH ruling on a §Fidelity blocker, keeps residuals blocking until every blocker is ruled (an empty adjudication neutralised them), and requires one coverage row per traced obligation of the contract it can read; `contract-drift` binds a `ready-verdict:` line to its committed `reference/<slug>-contract-red.json` (a self-written line is now a forged schema-valid artifact, not silence), checks `fork:` on the new re-cut line only (an old fork licensed every later drop), and treats the CI classifier, `ci-gate`, `pr-check`, `backlog:check`, the review rubric and the review skills as referees; a blocker is never NOTEd on an ordinary unit; referees never ride as carriers (`REV-1`); an ordinary verdict on a unit touching product or tests is committed under `reference/`; the driver reads `ready-verdict:` over `review: ordinary` when both are present; a stub or mutant experiment for a `REV-5` artifact runs in a detached worktree copy; a row-level obligation traced to `I#`/`scenario` is never dropped at CLOSE by the driver. A third audit found the structural flaw in that design: delete-on-done erased the doc and the artifact before the PR head merged, so with squash-merge no gate ever saw the flip, and the artifact check accepted a one-field JSON. Root fix: the verdicts stay on `main` (`reference/<slug>-{contract-red,final-green,ordinary}.json` — delete on done deletes the contract, never the record); a verdict is schema-shaped (eight axes, coverage, the unit it names) and carries `reviewed_sha`, which `check:contract-drift` binds to the `ready-verdict:` line in ANY diff (a two-PR split no longer dodges it) and which the new `check:pass-binding` (`tools/checks/pass-binding.mjs`, a CI step) requires at merge: a PR marked ready that changes product or test paths carries a landing verdict whose `reviewed_sha` is an ancestor of HEAD with only documentation changed since; draft PRs are skipped. A ready unit deleted beside production must leave that landing verdict. Referees are now the complement of what rides with product (product, tests, examples, deploy/perf, backlog/ADR docs, changelogs, lockfile, workspace/tsconfig) — an open rule, no growing list; `production` counts every shipped file under a product root incl. `tools/shadow-registry`. `blockers.mjs`: an empty adjudication never launders residuals, FALSE on a §Fidelity blocker cites the carrier as `file:line`, a named unreadable contract is invalid; the schema gains `reviewed_sha` and `findings[].evidence` (the executed artifact the critic reads). A dropped ADR-traced row names the ADR in its re-cut line; a hand-typed golden grades `missing`; the driver never sends an unverified unit past PICKUP. A fourth audit built the standard path in a scratch repo (flip + stub → delete-on-done → head) and watched both gates say OK: the aggregate diff read `draft → D`, the landing artifact was a 60-byte JSON, `ready_for_review` ran no CI and `pr:check` lacked the lane. Closed: a compiled draft deleted beside production must leave BOTH its Contract+RED and its landing verdict, a plain draft any landing verdict added in the diff; `check:pass-binding` validates the landing verdict's shape (eight axes / prose + reception with `by: critic|driver` for ordinary), refuses a re-pointed `reviewed_sha` on an unchanged file and a driver-REJECTed Fidelity blocker, and is a `pr:check` lane; CI runs on `ready_for_review`; parity cases (`tools/node-parity-runner/cases/**`) ride with the product as its RED and count as tests for the binding, the harness `src/` stays a referee; package-local `vitest`/`playwright` configs and `package.json`s are referees, and the referee check runs beside tests too; a `ready-verdict:` line added or changed on an already-ready unit binds like a flip; a dropped ADR row names THAT ADR; a Fidelity authority is written `AGENTS.md §Fidelity: …` or the verdict is invalid. Left for the user: branch protection requiring the CI gate at merge (ADR-0323) and reviewer identity behind a committed artifact — the two holes no rule can close; left in the canon: a count-preserving row swap (review's), the STOP-4 owner rule (a feedback decision), squash-merge orphaning `reviewed_sha` (the runner records `reviewed_tree` beside it). Canon size (README + rules + stages + artifacts + driver + skills): `main` 1557 lines, #307 1608, this tree ≈ 1690 — six mechanisms and three referee checks fewer; the lines went where the suite found silence (the standalone and no-doc lanes, the ordinary-review runner, the fork exit) and to `REV-12`.
- Codex gains the explicit-only `rifty-review-inline` skill, matching Claude's
  shared-context WIP review without checkpoint or merge authority.
- `pr:check` lanes follow the diff and time-outs rerun in isolation (2026-09-03): the gate classifies the working tree vs the `origin/main` merge-base with CI's classifier (`tools/checks/ci-change-scope.mjs`, which now also treats `.agents/**` and `.claude/**` as documentation, so docs-only skill/workflow PRs skip heavy CI too) — a docs-only diff skips `typecheck`, `build:libs`, `check:arch`, `test:run`, `test:parity` and names them; no `origin/main` → full gate (fail-open); `--all` forces the full gate. `test:run` runs with the JSON reporter; a red lane reruns its failed files once in isolation and reports `passed on isolated rerun` with the failure / vitest time-out counts and the host load average — a failure that reproduces in isolation stays red, an abort without a JSON summary never reruns. Evidence: docs-only PR #305 ran `test:run` three times, twice red on two unrelated time-outs (Vite production build 34.9 s > 30 s, parity-runner probe > 5 s) at load average 25–47 beside a neighbour worktree's gate, both green in isolation (5.8 s / 1.8 s) under the same host load — the contention is mostly the gate's own worker pool. `AGENTS.md` §DoD and `rules/pr.md` `PR-6` name the rule; `process-meta/pr-check-vitest-resource-starvation` narrows to the worker-count policy.
- Process cuts from the 2026-09-03 `no-coi-sandbox-tier` run (PR #304) and the 08-31…09-02 run audit (617 Codex sessions, 4.7B input / 94M uncached tokens): (1) `rifty-goal` no longer ends at a mode boundary — a whole-goal hand-off runs the §Stages loop in the hand-off session until the map is empty or a `STOP-1` item, and `stops.md` names the end of a stage as never a stop; the "one mode per invocation, fresh session per mode" clause put a Codex run to sleep for 2h21m after PICKUP + Contract+RED, the loop's only driver being Claude's `goal-run.js`. (2) `DEC-5` roles: fresh isolated context only where it is the evidence (reviewer, critic — `REV-11`); orchestrator + worker + runner are one driver session — "one role per session" was either that stop or silently violated (the same session did PICKUP, IMPLEMENT and the Final runner). (3) `DEC-5` waiting is harness-bound, overturning "sleeps ≥ 20 min, never polls per minute / background task + completion notification / work meanwhile": Codex clamps `exec_command` at 30 s and an empty `write_stdin` at 300 s (`MAX_YIELD_TIME_MS`, `DEFAULT_MAX_BACKGROUND_TERMINAL_TIMEOUT_MS`; probed 300.0 s) and kills unified-exec children at turn end, so the driver waits with one empty `write_stdin` per 5 min and nothing between polls — the audit counted 6 417 poll responses (21 % of responses, 38 % of input, ~10 % of uncached tokens) plus 26 status messages in 30 min, and an agent invented a "20-minute window" after which it would treat a live reviewer as an infra failure; a wait has no deadline. (4) `RDY-3`/`REV-2`/`REV-4`: a rule-id-only trace is a carrier note (no coverage row) and only rules that name the blocker themselves (§Fidelity, `REV-7`, `REV-11`, `REV-10` axis 3) are blocker authorities; everything else (`DEC-2` graft, `RDY-4`, `REV-8` forms) is a concern — the only blocker of the 09-03 slice was ADR prose (DEC-2 graft: one round, two reviewer runs, zero product lines); on #294, 15 HOLDS traced to no invariant. `backlog:check` keeps accepting the `→ <rule-id>` syntax; `blockers.mjs` is unchanged — the allowlist is applied by the reviewer and adjudication. (5) `DEC-2`/`AGENTS.md`/`docs/adr/README.md`: a new decision on an owned seam is a new short ADR citing the prior one — nothing removed, nothing grafted; supersede-by-removal only when every decision is overturned, partial overturn = dated §Corrections note — ADR-0373→0374→0375→0376 were four rewrites of one seam in three days, two deleted, the last graft a Final blocker. (6) `RDY-8` membership by delivery: a unit with no expected product delta (proof carriers, mechanism record, evidence, ADR) is `review: ordinary — proof-only` whatever its subject — one review, no Contract+RED, no rounds, its RED a mutant kill-list in `reference/`, the review verifying the product diff from `BASE` is empty; `STOP-4` split successors carrying only proof rows are minted that way; the landed record is `re-chart after <slice> (ordinary PASS @ <sha>)` (`REV-8`, `goal-run.js`) — the 09-03 proof-only slice took four reviewer runs and a round for zero product lines, and #294's admission / bounded-cause / descriptor children (8h27 / 4h03 / 3h31 for ≤ 19 product lines each) had the same shape. (7) `traps.md` `codex-sandbox-listen-eperm` + `implement.md`: `pr:check`, playwright and tsx lanes fail by construction inside the Codex workspace-write sandbox (`listen EPERM` on tsx IPC pipes and loopback) — run them escalated from the first attempt; every in-sandbox attempt cost 3–4 min (21 hits on #294, two on 09-03).
- Process re-cut into one map (2026-09-02, from the `no-coi-sandbox-tier` build-loop stops): the canon was ~1300 lines in 17 files across 5 places with no entry point, the convergence valve defined in 6 files with two formulas (prose: 2 rounds; `goal-run.js`: 3), and a stage's procedure split across a skill file, `decision-workflow.md`, the backlog README and a workflow prompt. Observed cost on one goal: a `ready` unit became a second frozen layer (any weakening = user fork), so the agent paged the user three times in a day to authorize splits it owned; the unit contract grew to 953 lines and a reviewer obliged to grade every clause produced 15 "prove more exactly" blockers none of which traced to an invariant; the count-delta valve fired on `1→1` twice and on `1→15` after a boundary change; each authorized split cost a full checkpoint pair (~3h). New layout `docs/process/`: `README.md` (layers / roles / stages / closed stop list / rule index), `stages/` (fit, pickup, contract-red, implement, final-green, checkpoint-run, rechart, close — input → output → gate), `artifacts/` (goal, map, ledger, unit, verdict — shape + owner/editors per section + line forms), `rules/` (`DEC` decisions, `RDY` readiness, `REV` review, `STOP` stops, `PR`, fault-classes, testing — one home per rule, cited by id). Skills are thin routers (`rifty-goal` mode files deleted); `AGENTS.md` points at the map; `decision-workflow.md` and `fault-classes.md` stay as stubs for immutable ADR citations. Rule changes: (1) `RDY-3` trace — every Acceptance/Parity/Fault row names why it exists (`→ I#` / `→ scenario` / `→ ADR` / `→ rule id`); untraced rows are notes, never coverage rows or blockers; (2) `RDY-4` size — one intent per unit, ≤ 15 traced rows, ≤ 200 lines, run state (evidence blocks, fork narratives) lives in ledger/`reference/`; (3) `RDY-5` re-cut is agent-owned at any time with a `re-cut:` line — only dropping/weakening a row traced to `I#`/`scenario` is the user's (fork → `rifty-refine`); `check:contract-drift` now verifies the re-cut line and a `fork:` marker on user-traced changes instead of freezing ready-contract text; (4) `REV-3` severity — `concern` is advisory and never spends a round, `weak` coverage is report-only, `missing` blocks; coverage rows carry `trace` (`blockers.mjs`, `review-schema.json`); (5) `STOP` — the count-delta convergence valve and "valves take no budget argument by design" (2026-08-31) are overturned: rounds are declared per unit at pickup (`RDY-9`, defaults 1/2), a stalled blocker skips the remaining rounds, both route to ONE agent-owned re-cut against the destination (`STOP-4`), and only blockers surviving that re-cut stop to the user; `STOP-1` is the closed list of user stops (observable-scope fork, premise, post-re-cut exhaustion / 2nd escalation, slice cap, destination conflict) — push, draft PR, split, re-cut, band/rounds, rechart never ask; (6) `DEC-5` one role per session, decisions written to the journal before they can leave context, no per-minute polling of long children; (7) split successors carrying only certified rows inherit Contract+RED, band ≤ 4 gets a single find pass. Machine gates: `backlog:check` enforces trace + size on ready items `created ≥ 2026-09-03`; `contract-drift` treats lineage lines (`ready-verdict`/`contract-red`/`final-green`/`review`/`re-cut`/`override`) as journal. (8) `REV-8` lineage cut to three records: `ready-verdict:` at pickup, one overwritten status line per checkpoint (`final-green: round n/budget — blocker @ sha`, committed with the fix batch — no verdict commits), and the Final PASS inside the mandatory `re-chart after <slice> (final-green PASS @ <sha>)` ledger line, which is also the next slice's `BASE`; binding = `git diff --quiet <sha> HEAD -- . ':!docs/backlog' ':!CHANGELOG.md'` instead of hand-written tree hashes; split successors name their predecessor, copy nothing. On #294 that was 16 verdict-bookkeeping commits of 83 and ~60 commit/tree hashes in prose. Field references: Spec Kit (constitution vs regenerated spec/plan/tasks; only CRITICAL blocks), Wayfinder (destination frozen, route agent-owned, findings quote the spec, never loop review to clean), Shape Up (appetite + circuit breaker + scope hammering), BMAD (severity-graded advisory gates, `decision_needed` only for intent ambiguity).
- Probe-or-fog was a false dichotomy (2026-08-31, from the `no-coi-sandbox-tier` run stop): FIT offered every assumption exactly two exits — probe or fog — and neither is "ask the user", though FIT is interactive and the user is present. The 2026-08-28 FIT critic named the cheaper rival route (a coi-serviceworker shim delivering full COI) as problem 1; four of its five problems were routed to the user, P1 was routed to a probe because one existed for its technical half — while the deciding half ("does the value require the host page to stay non-COI?") is pure observable scope and was answerable in one sentence. Its fog line asked both halves in one sentence and exited on the technical one. Three days later the probe collapsed mid-run, the run stopped, and the goal document contained no clause excluding the rival route, so the agent concluded the epic was near-pointless and the user had to hand-feed the discriminator. Fix: owner-typing precedes the probe-or-fog choice — user-owned observable scope answerable now is ASKED at FIT (a mixed question is split; an answer that could invalidate the destination is never fog, since a frozen goal's only in-run exit is close + re-fit); fog lines carry `owner: user|agent` and `owner: user` routes to `rifty-refine` at PICKUP, never to a probe; the answer lands checkable as an invariant or `rejected route: <route> — violates <I#>`; a premise objection at a checkpoint is a concern that stops the run to the user, never a blocker/round/attempt, answered by citing that line. `rifty-goal` FIT 3-4 + PICKUP 2, `docs/backlog/README.md` §Epic fit, `epics/TEMPLATE.md`, `fault-classes.md` §Review convergence (Premise row), `rifty-review` axis 2. No new gate; `backlog:check` unchanged.
- draft→ready timing made explicit (2026-08-31): the docs stated the transition but never WHEN it fires, so a reader (agent or human) reads the pipeline as intake → ready items → hand-off. Actual boundary: the ready `goal.md` — a goal hands off with its children still `draft`, each compiling at its own PICKUP, JIT per slice; FIT never compiles a child; outside a run a settled draft may compile at intake, verdict still the unit's Contract+RED at pickup. `decision-workflow.md` §Backlog readiness (new WHEN paragraph), `docs/backlog/README.md` §Epic fit, `rifty-goal` FIT 5. No gate or behavior change.
- Contract+RED stall fix (2026-08-31), from two non-converging runs (#289 recursive contract split; `no-coi-sandbox-tier` 12 rounds, 115 blockers, 0 product lines): the pre-implementation checkpoint asked the reviewer to imagine a wrong implementation of code that does not exist yet — an infinite generator — while the review boundary was borrowed from the delivery form. Four changes, no budgets or counters: (1) review scope is the unit of work, not the PR — Contract+RED reviews the contract + its RED, Final+GREEN the slice diff from the prior landed slice's tree; certified slices and out-of-scope carriers (docs/CI/tooling/harness) raise no coverage row and never block; (2) the adversarial mutant judgement stays at Final+GREEN, where code settles it — Contract+RED admits four blocker classes, each carrying an executed artifact (false oracle fact / uncovered User-scenario line / RED not failing or failing wrongly / RED passing unimplemented), matching the bar the contract itself carries; (3) two valves end the round loop instead of grinding — Contract escalation (2nd consecutive Contract+RED blocker; 2nd escalation in a lineage stops to the user) and Convergence (blocker count not strictly falling across two rounds = fixes grow the surface, restored from the 2026-07-11 guard dropped on 2026-07-25), with attempt counts recorded in the unit doc so the count is observable and `goal-run.js` taking no round-budget arg; (4) two `## Challenge` premise classes (value does not follow / materially cheaper direct authority) now block `draft→ready`, closing by answer or recorded user override. Plus (5) checkpoint membership is decided once per unit at pickup and recorded (`review: checkpoints|ordinary`) — a run loop that checkpointed every child regardless is what put a CI/harness unit (`no-coi-substrate-lane`) through 12 Contract+RED rounds it never owed; in/out is judged by ROLE in the unit, so the unit's own RED counts even under `tools/`. Replayed against both stalled trees with these rules: `no-coi-substrate-lane` went 11 blockers → 0 (32/32 coverage pass, 4 ordinary-review concerns); `esbuild-pack-member-differential-proof` returned 6 blockers, each carrying an executed mutant run instead of an imagined encoding, plus a concern that several sibling units were flipped `ready` against their own Challenge. `fault-classes.md` §Review convergence, `rifty-review` §Checkpoint run, `docs/backlog/README.md` §Challenge, `decision-workflow.md` §Backlog readiness + §Goal runs, `rifty-goal` PICKUP, `.claude/workflows/goal-run.js`.
- Retro #256 (2026-08-29): probe-or-fog widened to internal scope-carrying mappings ("path X is the issue scenario"), not just external semantics — the #256 epic-critical miss rode such a mapping frozen unverified (`rifty-goal` FIT §3, `decision-workflow.md` §Goal runs); reviewer + test batteries run as background tasks with completion notification, never fixed-interval sleep/poll loops — idle waiting is a defect, 10.8h of 22h slept in polls (`rifty-review` §Checkpoint run). Blocker-bar and prior-verdict-carry parts of the retro superseded by the landed authority-certification scheme (#274/#275 retro entry below).
- Backlog input re-cut to a single human window (2026-08-29): `rifty-refine` = the entry for user-brought ideas/findings — dedup-scan → grill (frontier rounds; no fork → skip, formalize-only) → `rifty-to-backlog` formalize tail, one invocation; `rifty-to-backlog` direct invocation narrows to mid-task/agent intake (never interviews — fork recorded + manual refine requested); refine flips to implicit-invocable (openai policy). Routing: `AGENTS.md` §Data sources. Machine paths unchanged: `decision-workflow.md` §Backlog readiness, goal-run workflow, `rifty-goal` PICKUP/RECHART/FIT, `rifty-fix`.

- Goal signoff gate removed (2026-08-28): a ready `goal.md` needs Outcome/User scenario/Invariants/tier only — no user `signoff:` line; FIT flips `status: ready` itself and every backlog write-up (capture, FIT, re-fit) ends with a mandatory user-facing completion report (what was recorded, challenge problems verbatim, what happens next) — a report, not an approval ask; pushback re-opens FIT. `docs/backlog/README.md` §Report + §Epic fit (canon), §Challenge, `rifty-goal` FIT step 8, `rifty-to-backlog` step 6, `goal-run` workflow gate, `decision-workflow.md` §Goal runs. Machine gates unchanged (`backlog:check` never enforced signoff).

- Goal-run scheme re-cut (2026-08-28): PR count per goal is a weak rule — one draft PR per goal by default, opened at the goal's first Contract+RED and carrying all slices; splitting allowed, never required (`AGENTS.md` §PR, `docs/backlog/README.md` §Goal run; "landed" = Final+GREEN on the goal branch — `rifty-goal`/`rifty-review` merged→landed). Claude sessions may drive the loop deterministically via the `goal-run` workflow (`.claude/workflows/goal-run.js`): slice loop until the map is empty, then CLOSE; any user-owned decision (fork/refine, signoff, caps) returns a structured stop, re-invoke resumes off disk state; skills stay canon — the script owns only order, gates, bookkeeping. FIT stays inline (interactive). While a goal is in a run the invoking session is an observer: launch/re-invoke + brief status relay only, no tracked-file edits (a hand edit voids tree-bound checkpoint verdicts); sole exception — named stop-resolution with the user (`rifty-refine`).

- Backlog intake gains an advisory premise-challenge gate (retro of #279: hop-count hypothesis was never sized against the whole and no actor had a mandate to attack it — every gate certifies conformance to a frozen goal, none its correctness): every new item/epic (`created` ≥ 2026-08-27) carries `## Challenge` — one fresh independent critic attacks the premise (value follows? impact sized against the whole? cheaper route?) and names problems explicitly, especially user experience and project direction; verdict advisory, surfaces verbatim at FIT signoff and in the capturing PR body, never blocks. `docs/backlog/README.md` §Challenge (canon), `rifty-to-backlog` step 5, `rifty-goal` FIT step 7 + RECHART graduate, templates; `backlog:check` enforces presence + verdict line (created-date cutoff, older docs grandfathered); three 2026-08-27 perf drafts backfilled with live critic verdicts.

- `rifty-goal` CLOSE: ledger walk extends to `map.md` `## Open questions` fog lines (carrier or explicit drop each; fired trigger → carrier, never drop); recorded before/after numbers require a direction verdict, not a bare table (retro of #279 goal close: three fog lines died with `map.md`, after-numbers regressed with no statement). Same clause mirrored in `docs/backlog/README.md` §Goal run.

- Review checkpoint = ultra two-pass fan-out + coverage matrix (retro of #274/#275 sessions, replay-validated on the #274 attempt-1 snapshot): reviewer runs at `model_reasoning_effort=ultra`, spawns parallel per-lens subagents, must be exhaustive in one pass; second tail pass hunts only past a settled prior-findings list; `review-schema.json` gains required `coverage` (row per Fault-matrix line / Acceptance clause / public API entry / frozen artifact, adversarial pass/weak/missing), `blockers.mjs` blocks on any non-pass row; `weak` bounded — names the concrete wrong implementation + declared clause it violates, deeper hardening → concern, row stays `pass`; reviewer role = certification against declared authorities with two symmetric errors (miss / over-block): blocker requires its violated authority cited (`authority` field, `blockers.mjs`-enforced), beyond-declaration strengthening lands concern/backlog; undeclared obligation → contract re-refine, not another round (`fault-classes.md` §Review convergence).

### Added

- **Shared-memory-free no-COI sandbox tier.** Existing headerless Chromium apps can create a capability-reported SDK sandbox, install and build real Vite 7, mount HMR preview, persist acknowledged OPFS writes across reload and explicitly restart a wedged realm without changing host COOP/COEP posture. Proof: `docs/backlog/distribution/reference/no-coi-sandbox-tier-closure-evidence.md`.

- `docs/process/traps.md` — hard-won gotcha cache (worktrees/git, CI/PR verification, e2e, browser runtime/bundling, testing discipline, tooling wiring) + `AGENTS.md` pointer; landed from the stranded `docs/agent-traps` branch (b83415482).

### Changed

- **Goal artifact v2 + `rifty-goal` skill.** An epic is a directory
  `docs/backlog/epics/<slug>/` — frozen `goal.md`, live `map.md`, append-only
  `ledger.md` (`epics/TEMPLATE.md`); the `goal_baseline` marker,
  `check:goal-contract`, and `check:budget` retire — frozen-ness = file
  immutability, bands live in the ledger, review-owned (`rifty-review` axis 5).
  `rifty-goal` drives FIT / PICKUP / RE-CHART / CLOSE: rolling re-planning
  inside the delivery loop (probe-or-fog, JIT bands, fog graduation) and a
  closure ledger walk exporting knowledge before the goal dir is deleted.
  Drafts are typed (question | finding); declined concepts get a durable table
  (`docs/adr/README.md`); `docs/research/` gets route-or-tombstone. Active goal
  `fault-honest-sw-preview` migrated content-identically.

- **One contract gate: readiness verification = the pickup Contract+RED
  checkpoint.** The standalone fresh-context readiness judge duplicated the
  checkpoint (same fresh-context raw-contract read, weaker scope — no RED/diff)
  and charged every convergence loop twice: a 19h eval-parity session ran ~26
  judges beside 13 checkpoints finding the same blocker classes, while the
  judge-blessed item itself arrived with 3 oracle errors. §Backlog readiness
  now: compile with reproducible artifacts → `ready`; the checkpoint records
  `ready-verdict: <date> — Contract+RED @ <sha>` at pickup (the goal-run
  special case is now the general rule). The evidence gate moves to capture:
  `rifty-to-backlog` gate 5 refuses model-memory oracle claims — artifact or
  open fork. Accepted trade: a compile-only flip stays unverified until
  pickup; the demotion rule (§Backlog readiness 5) covers it.
- **`pr:check` runs its tasks sequentially.** `test:run` and `test:parity`
  each saturate every core; the concurrency pool made them time-fail each
  other (3/3 aggregate runs in the eval-parity session) while each lane passed
  alone. Pool deleted rather than phased (supersedes `d7f862bc5` by owner
  call): the heavy tasks dominate runtime, so parallelism bought seconds and
  cost green runs.
- **Gates anchor to content, not commit history.** `check:contract-drift`,
  `check:goal-contract`, `check:budget` now read one aggregate merge-base→head
  diff; commit-topology machinery (pickup inference, marker lineage walking,
  per-commit attribution, ancestor checks) is deleted. A 4-day session audit
  found the history anchors' only real catches were self-inflicted — the
  rebase-replay CHANGELOG triplication existed because the gates themselves
  forbade merge-from-main — while costing three full re-reviews of
  byte-identical trees, forced separate demotion PRs (#233→#235, #241), and
  marker-SHA squash fragility. Now: a ready contract must match merge-base
  (allowed deltas: pickup `ready-verdict:` line, exact `blocked_by:`
  subtraction, `ready`→`draft` demotion — in-PR demotion is legal, the
  §Backlog readiness 5 separate-PR mandate is gone); epic frozen fields are
  checked against merge-base, inductively frozen since bootstrap;
  `goal_baseline` is an opaque write-once run id gates never resolve — merge
  strategy and squash are irrelevant; the insertion band excludes
  `docs/backlog/**`; merge-from-main is legal. Review verdicts bind to the
  checked tree, not the commit.
- **Two context-cost gaps, both measured on real agent sessions over this repo.**
  A full audit of two 132h Codex sessions (43 and 31 compactions, 894M and 518M
  billed input tokens) found the two largest avoidable sinks, neither of which a
  bigger context window fixes. (1) `rifty-review` launched the checkpoint
  reviewer as a live process and polled its stdout every 30s, pulling the
  reviewer's OWN file reads, test runs and hook noise into the caller's window —
  ~1.3k tokens per poll, peaks at 10k, 12-24 polls per run, 15.8% of one
  session's entire bill — while the binding verdict was already on disk via
  `-o`. The documented command now redirects stdout to a log; liveness comes from
  process state (proven by 109 real polls that returned empty output and still
  reported `Process running`), and the log is read only when `verdict.json` is
  missing. (2) Reads of a file already in the window were 42-45% of all reads,
  but with a line multiplier of 1.04-1.11 — not repeats, a sliding line-number
  walk over files too big to read at once. `installer.ts` (3066 lines) took 213
  reads = 12.5% of every source-read token; top-10 files = 38%. New gate
  `pnpm check:file-size`: prod sources ≤ 800 lines, today's 48 offenders pinned
  at current size and shrink-only, real burn-down re-recorded so it cannot
  regrow. Burn-down plan:
  `docs/backlog/toolchain-build/oversized-source-burndown.md`.
- **An epic fit now ends with its marker, and the marker SHA must survive the
  merge.** Two gaps found by handing a freshly fitted epic to an agent: §Epic fit
  stopped at sign-off, so the fit PR landed without `goal_baseline` and the run
  needed a second contract-only PR — exactly the chain §Autonomous goal forbids;
  and nothing said that `check:goal-contract` re-reads the epic AT the baseline
  SHA on every later source PR (`goal-contract.mjs:366`), so squash-merging a
  bootstrap PR whose marker points at one of its own commits silently breaks
  every source PR after it. §Epic fit gains step 6 (marker in the same PR, fit PR
  = bootstrap PR) and §Autonomous goal 2 states the two safe shapes: merge-commit
  the bootstrap PR, or make the marker the branch's first commit pointing at the
  merge-base (squash-safe, correct when the epic is already landed).
  `fault-honest-sw-preview` gets its baseline here in the second shape.
- **Writing an epic up is ordinary work, not a blocked ask.** `epics/TEMPLATE.md`
  read "Invariants authored with the user … the run proves them, never writes or
  edits them", which conflated fit time with run time and turned "flesh out epic
  X" into a refine-request. New `backlog/README.md` §Epic fit orders the write-up
  (tier → invariants DRAFTED from the ratified Outcome/User scenario/Decisions →
  each checked false on main with evidence → Budget slices → user sign-off
  recorded as `invariants-signoff:`); only a statement needing unsettled scope
  goes to `rifty-refine`, and a missing signature blocks the RUN, not the write-up.
  `AGENTS.md` §Data sources routes there. Applied to `fault-honest-sw-preview`
  (`tier: robust`) and `wasi-in-browser-showcase` (`tier: works`), which now
  carry invariants + slice bands; 8 legacy epics remain
  (`process-meta/ready-epic-goal-shape-debt`).
- **TTY parity composes exact one-axis native resizes.** The oracle signal-settles GNU `stty` column/row mutations; rifty's combined frame stays separately pinned.

- **PR = one delivered behavior; process state never opens a PR.** New
  `AGENTS.md` §PR — unit of delivery: contract flips, demotions, re-cuts,
  splits, intake drafts and lineage commit into the delivering unit's branch,
  and a finding never opens a second PR. The successor-PR mandate and the
  two-checkpoint cap that forced it are deleted (`fault-classes.md` Checkpoints
  / Lineage / Contract escalation, `decision-workflow.md` §Autonomous goals 5,
  `rifty-review` §Checkpoint run, `backlog/README.md` §Budget, `epics/TEMPLATE.md`
  and 14 live item copies). Contract+RED-before-implementation and
  Final+GREEN-on-one-SHA are unchanged — only the cap on re-cuts is gone;
  escalation now re-refines the contract in place. Baseline: one autonomous run
  spent 17 PRs on ~5,000 net lines, 7 of 13 merged PRs carrying zero production
  source. The rule binds agent-initiated PRs only — a PR the user explicitly
  asks for is their call, opened with what it carries named. Still PR-scoped and
  unresolved: PR-open timing, epic bootstrap, and mid-build demotion —
  `docs/backlog/process-meta/autonomous-epic-runs.md`.
- **Docs-only PRs skip 14 unit/browser jobs.** A first-party merge-base
  classifier now treats only `docs/**` and conventional documentation files as
  non-code; everything unknown fails open to the full gate. Unit/parity,
  Chromium e2e, and browser-unit jobs skip documentation-only PRs, while
  lint/type/build, generated-compat drift, and focused docs contract checks
  still run. A stable non-matrix `CI gate` reduces applicable results for
  future branch protection; the reducer lives in a unit-tested
  `tools/checks/ci-gate.mjs`. A dead `change-scope` job fails open — heavy
  jobs run via `!cancelled()` conditions instead of silently skipping
  (fault class false-fallback). Baseline: docs-only PR #177 spent 3,091
  runner-seconds across the 14 heavy jobs.

- **PR CI wall-clock ~24m → ~5m: e2e lanes sharded, unit split.** The light
  lane (23.4m serialized: 107 tests × ~13s, `--workers=1` for owner cold-boot
  starvation) now runs as 8 `--shard=i/8` matrix jobs — each shard its own
  runner, still workers=1, so the one-cold-boot-per-machine invariant is
  untouched and serial groups travel whole into a single shard. heavy → 2
  shards; `unit-and-conformance` runs `test:run`/`test:parity` as parallel
  matrix jobs. Baseline: 4 PR runs 2026-07-22/23, light lane 19.5–24.5m ≥ 4×
  every other job. Also drops `playwright install-deps` on browser-cache hit
  (ubuntu-latest already ships chromium's shared libs via Chrome): its apt tail
  is bimodal — 11s p50 / 440s max across 12 parallel shards — and with a
  sharded matrix the max IS the wall-clock; a lib dropped by a future image
  update fails the browser launch loudly. Packed Workbench acceptance runs once
  on light shard 1 instead of once per shard. Installed external packages are
  materialized outside pnpm's store layout before `npm pack`, so the acceptance
  sees one ordinary package tree with preserved executable modes on every host.

### Added

- **Shadow-series decision set (replaces PR #160; branch kept as quarry).**
  ADR-0307 re-scopes the install-trust oracle to an install-protocol commit +
  at-open package.json/lockfile compare — extraneous `node_modules` writes
  never invalidate (probe vs real npm 11.17.0/Node v24.16.0 recorded in the
  ADR; probe PASSED, so the quarry's Vite temp-cache cluster and conditional
  slice are dead). ADR-0308 fixes the package-generic builtin
  shadow-substitution registry with optional runtime binding; ADR-0309 one
  package-tree authority; ADR-0310 Sass Pattern-1 synthesized facade over the
  exact pure-JS `sass@1.100.0` twin (differential spike evidence in the ADR).
  Epic `honest-shadow-substitutions` re-refined on fresh main
  (`tier: production`, §Budget slice bands); `check:budget` enforces
  hand-written diff bands (>1× warn, >2× fail) and the
  new-coordination-mechanisms sweep for PRs declaring `Budget-Slice:`;
  `refs:check` learns quarry ADR numbers 0249/0295–0304.
  `esbuild-substitution-strategy-reconciliation` folded into the
  `esbuild-vite-cutover` slice.

### Fixed

- **Node eval parity isolates host handled-rejection warnings.** The Node Worker
  adapter consumes its host-only `rejectionHandled` event, so deferred `-p`
  Promise inspection cannot write `PromiseRejectionHandledWarning` into guest
  stderr after the process terminal cut; `unhandledRejection` stays authoritative.

- **Node eval oracle CI no longer drifts with floating Node 24 patches.**
  Unit/parity and browser jobs that execute the frozen v24.16.0 oracle now pin
  that exact patch; a job-scoped guard rejects missing, duplicate, or floating
  pins. Eval differentials run in at-most-eight-worker cohorts while the identity
  proof retains exactly two simultaneous children, avoiding host Node's native CJS
  lexer crash without weakening coverage.

- **Autonomous-run gates keep executable Contract+RED before ready authority.**
  One tri-state path classifier now drives source pickup, contract drift,
  budget mass, and mechanism scanning. Test/fixture paths—including multi-dot
  test tails—never claim production pickup or consume the hand-written budget,
  while ordinary docs such as `test-coverage-debt.md` remain counted.

- **Goal-marker CI audits the pull-request lineage.** GitHub checks out a
  synthetic merge commit whose first parent is `main`; `check:goal-contract`
  now walks the exact event `pull_request.head.sha` while retaining the merged
  worktree for all content checks. A bootstrap marker can no longer fail CI by
  being misread as one combined merge commit, and malformed PR head identity
  fails loudly.

- Snapshot drift checks now compare canonical decompressed bytes, so valid gzip
  output from different Node/zlib platforms does not fail CI.

- **`check:arch` now sees type-only boundary violations without inventing
  runtime cycles.** The checker runs an emitted-runtime graph for exact cycle
  detection and a type-inclusive graph for layer, internal, and sealed-entry
  policy. An erased type edge can no longer bypass an import boundary or make a
  mixed type/value graph fail as a runtime cycle.
- **Eddy S3 durable store handles closure hashes containing `/`.** Yandex
  Object Storage rejects SigV4 PUTs whose canonical URI signs `%2F`; the
  store now signs the raw-slash object key while leaving `+`/`=` encoded, and
  the regression proves a client-shaped public `%2F` GET resolves to that same
  object, so standard base64 closure hashes no longer degrade to
  `x-eddy-store-durable: 0`.
- bench: the `viteReadyMs` stage marker follows real vite's own ready banner
  (`VITE vX.Y ready in N ms`) — the rifty-authored `[vite] dev server ready on
  port` line died with the generic dev-server lifecycle (PR #109), so stage
  attribution silently recorded null since then.

### Changed

- **Eddy launch headline re-measured on the real production transport.** With
  `443/udp` open on the shared security group, Chromium `auto` still negotiated
  `h2` for both production origins (`registry.rifty.dev` via the Yandex CDN and
  `eddy.rifty.dev`). The committed benchmark is now the production `auto`
  median-of-5: standard **5180ms** → eddy **2761ms** = **1.88x**. The committed
  artifact does not carry the full h2/h3 matrix evidence, so the HTTP/3
  validation item remains open and the quotable user headline is only the
  production `auto` run.
- **eddy.rifty.dev now resolves directly against npmjs.** The on-VM side-
  container A/B for express+eslint cold resolves measured the former CDN proxy
  upstream at **8.668s** median (19.269s, 8.668s, 5.265s) and direct
  `https://registry.npmjs.org` at **4.682s** median (4.232s, 4.682s, 4.792s),
  with no 429/rate-limit signal and the same closure hash. The live COI compose
  and checked-in deploy template now use direct npmjs for eddy; the browser
  standard install path still uses `registry.rifty.dev`.
- **eddy.rifty.dev now uses the S3-compatible durable bundle store.** The live
  VM carries `EDDY_S3_*` only in secret-bearing metadata, not in git. Verified
  2026-07-07: POST returned `x-eddy-store-durable: 1`; the public
  `eddy-bundles` object HEAD returned `200` with
  `Cache-Control: public, max-age=31536000, immutable`; after a VM cold restart,
  `GET /bundle/<hash>` returned the same hash with `durable=1`. The
  `eddy-cdn.rifty.dev` origin is now the bucket with CDN-added ACAO `*` and
  CORP `cross-origin`, so cacheable GET-by-hash no longer needs the VM on a CDN
  miss.

### Added

- **Backlog capture/contract split + refine altitude + epic tier.** Findings
  enter through the new `rifty-to-backlog` skill (classify → dedup → gate →
  mint; the gates from the anti-overengineering set fire at capture, not at
  refine). `rifty-refine` gains the altitude rule — Acceptance pins
  observables, never carriers; unresolvable forks settle by throwaway spike;
  direction forks (point-support vs generic, tier raise) go to their own ADR —
  retiring the mechanism-prescriptive speculative contract failure mode
  (rejected first `vite-temp-install-claim-churn` contract). Epics may declare
  `tier: works|robust|production` (validated by `backlog:check`; items
  inherit): tier × boundary model = the fault rows in scope, and a finding
  above the declared tier parks pending a tier-raise ADR instead of minting
  work. `rifty-review` gains a goal-drift axis: delivered user-visible outcome
  must equal the originating contract, and a contract-wording edit landing in
  the same PR as its implementation is treated as the contract-level "never
  edit a test to make code pass" — now also enforced mechanically by `pnpm
  check:contract-drift` (in-place edit of a ready item / ready|in-progress
  epic in the same diff as apps/packages/services source = fail; adds and
  delete-on-done closures stay normal flow). Epic hand-off hardened for
  autonomous runs: ready epics enumerate Items in dependency order with a
  substrate-first rule (shared mechanism = existing owner, first item, or
  ADR-separate), and epics handed to a run declare `## Budget` tripwires
  (scope outside ready items, contract edits, new mechanisms, review rounds,
  diff estimate) — over budget stops the run, never absorbs silently; the
  deferred orchestration/detector/trial half is recorded in
  `backlog/process-meta/autonomous-epic-runs`. Also repairs a sentence split
  mid-way by the reachability-gate insert in decision-workflow.
- **Anti-overengineering process gates.** Four rules aimed at the workbench
  retro findings (five sibling correlation engines, distributed-systems fault
  machinery on in-browser ports, 101-file unowned `glue/`): fault-classes
  §Boundary failure models (refine cites the boundary's physical fault surface,
  strikes impossible axes), §Class-kill mechanism sweep (design-time,
  codebase-wide: third copy of a coordination mechanism = defect),
  decision-workflow workspace-internal shared-primitive tier (shared helper via
  `/internal` subpath = REVERSIBLE — removes the gradient that made app-local
  copies free) + own-product reachability gate (`ready` needs a user-action
  repro path; audit findings without one stay `draft`), and `pnpm
  check:dir-owner` (source dir > 30 direct prod modules carries an owner
  README; glue/workers/builtins/commands got theirs).
- **Bench transport matrix (`pnpm bench --transport matrix`,
  perf/eddy-http3-cold-validation).** The harness PINS Chromium's transport for
  the measured remote origins (h2 = `--disable-quic`; h3 =
  `--origin-to-force-quic-on` on the registry + eddy + optional bundle hosts —
  no TCP fallback) and VERIFIES the pin with per-run evidence tied to the
  measured requests: measured-window request counts per origin + a post-window
  CDP protocol probe (`Network.responseReceived`; page-context probe shares the
  context's socket pools; runs bounded and after the sample so it never primes
  the measured connections or hangs the harness). Proof is EXACT, PER RUN and
  PER PASS: a used origin lacking the pinned protocol (`http/1.1` under an h2
  pin refuses too — the artifact labels the leg h2) or lacking any positive
  proof (`unreachable` / `unknown`), and a pinned run or pass that made no
  measured-origin request at all (vacuous probe-only evidence), each refuse
  the pass (`unmeasured` + note; evidence still recorded under
  `transportMatrix.<mode>.<phase>.transport` with phase-local
  `originProtocols` + the verbatim per-run `runs` audit list) — never a lying
  median. The top-level headline stays the `auto` eddy-vs-standard result (the
  transport real users get), while `h2` and `h3` sit beside it for the
  controlled comparison. Single-mode `--transport auto|h2|h3` stays available
  for focused diagnosis. `auto` records evidence without pinning (end-of-run
  connection class, no per-request claim).

- **Source-grep test ratchet (`pnpm check:source-grep`, epic
  playground-testable-core).** CI refuses new
  `expect(source).toContain`-style tests in apps/playground and forces the
  allowlist burn-down (opened at 15 files/888 asserts, closed at 11/141) to be
  recorded (exact-count match, both directions). Wired into `pr:check` and the
  CI lint-and-typecheck job. Review round 2: the scanner also walks the
  `tests/browser-unit` lane (`*.spec.ts` — a grep there bypassed the gate) and
  refuses a positive-count allowlist entry without a recorded `why`; the
  repo-wide sweep of pre-existing package greps is backlog
  `toolchain-build/source-grep-ratchet-repo-wide`. Review round 3: the ratchet
  keys on assertion IDENTITY, not just count — each entry also records a
  `digest` of the normalized assertion-signature multiset, so swapping one grep
  for another at the same per-file count (invisible to a count-only ratchet) is
  refused unless the entry is re-recorded (digest + why) in the same PR.
- **Browser-unit test lane (ADR-0196, epic playground-testable-core).**
  `pnpm test:browser-unit` — thin Playwright harness (`unit-harness.html`, no App
  boot) on the playground vite dev server: worker-side modules behaviorally tested
  against the REAL owner worker under COI (owner ready + pty exec + vfs-write ack +
  preview republish handshake). Own CI job; serial; isolated port.

### Fixed

- **Bench install metric un-parked from a retired terminal marker.** The
  rifty-authored `[vite] dev server ready on port` line the install leg awaited
  was retired (readiness went out-of-band with the generic dev-server
  lifecycle), so every install pass timed out at 180s — unnoticed because CI's
  bench smoke runs the cold-start leg only. The leg now waits for real Vite's
  own ready banner (`VITE vX.Y ready in N ms`), keeping
  `npmInstallToFirstViteResponseMs` honest.
- **Bench eddy pass must prove it used eddy.** A resolver-configured install can
  fall back to the standard path and still reach first Vite response. The eddy
  pass now refuses the sample unless the terminal contains `via eddy (fast)`,
  the line emitted only when `install()` returned `source: 'eddy'`.
- **Standard-path registry fetch bound is closed.** The earlier
  fault-honesty changelog entry named
  `npm-client/registry-fetch-no-progress-bound` as the remaining open
  standard-path gap; ADR-0201 and the shared npm-client `bounded-fetch`
  chokepoint deliver that item and delete it.
- **browser-unit: the restore-gate spec no longer races the 250ms slow-progress
  threshold.** The stamp rework (PR #107, ADR-0187 Corrected) removed the awaited
  OPFS drains from the instant restore path, so a fast host could finish the
  restore before the threshold and the gate's progress line never printed. The
  spec now holds the snapshot response 600ms (latency shaping only — real bytes,
  real restore path) so the gated exec provably overlaps the in-flight restore.
- **`pnpm bench` refuses a partial or foreign-server measurement.** Two Fidelity
  hardenings on the install metric: (1) a pass now records `measured` ONLY when
  ALL `RUNS` samples reached first Vite response — a partial set (e.g. 1/5 after
  flakes) is `unmeasured` with the success count, never a launch-citable thin
  median; (2) the harness fails fast if the strict port is already serving
  (a stale/foreign dev server the run would measure instead of a fresh one) and
  refuses if its own spawned dev server exited before serving.

### Added

- **Fault-honesty process kit (PR #107 retro: 19 review rounds → systemic fixes).** `docs/process/fault-classes.md` — one taxonomy (8 fault axes + honest-outcome contract + class-kill rule) mined from #107's findings; Fault tier added to the test pyramid (`docs/process/testing.md`); new cross-tool `rifty-fix` skill (root cause + class sweep + RED-first fixing discipline); AGENTS.md gains the «3+ review rounds = systemic defect» Fidelity rule and a DoD mergeability gate for infra PRs (fault-matrix rows covered + `rifty-review-loop` converged — gates, not agent opinion); `rifty-refine` + backlog TEMPLATE gain a `## Fault matrix` contract section for infra items; `rifty-review-loop` gains round-3 class escalation and fixes per `rifty-fix`. Draft epics sliced by entity (one subsystem = one implementer context): `fault-honest-build-caches` / `fault-honest-opfs-persistence` / `fault-honest-sw-preview` / `fault-honest-npm-install` / `fault-honest-boot-restore` + items `process-meta/fault-tier`, `process-meta/draft-gate-enforcement`. `fault-honest-sw-preview` refined to `ready` (first Fault-matrix contracts): `service-worker/preview-blocked-host-hang` (diagnose+fix the lost vite 403 — unblocks preset-deglue's allowedHosts retirement, now cross-referenced in `net/preview-websocket-bridge`), `service-worker/preview-dispatch-termination-chokepoint` (settle on every terminal event, parity-first synthesized errors, covers loopback http.request), `net/preview-ws-bridge-termination` (WS/HMR sockets error, never park); epic-level decisions ratified: parity-first failure UX, all three broker flows in scope. Refine round 2 then DISSOLVED three of the five epics on evidence (honest stale-check, delete-on-done): `fault-honest-build-caches` — all in-memory loader caches are already fault-proven (source-text-validated hits + invalidation tests); its one real target, the not-yet-built persistent transform cache, now carries a BINDING `## Fault matrix` inside `runtime-js/persistent-esm-transform-cache`; `fault-honest-npm-install` — pins corrupt/TTL/cap + tarball integrity-reverify already tested in #107, residual quota rows folded into the vfs completion item, standard-path fetch bound stays owned by `npm-client/registry-fetch-no-progress-bound` (`cold-npm-install-speedup`); `fault-honest-boot-restore` — corrupt-artifact degradation already proven, its unique value became one child item. `fault-honest-opfs-persistence` refined to `ready` with 4 ready children: `vfs/opfs-persist-hang-watchdog` (a never-settling OPFS op becomes a bounded ledger failure — flush/stamp gates can no longer park), `vfs/iso-git-ref-torn-write-rows` (reload mid-commit never corrupts the graph; FIFO = the pinned atomicity primitive), `vfs/persist-ledger-fault-rows-completion` (rename move-stage, mid-queue isolation, consumer-visible tarball/pins rows), `playground/reload-crash-consistency-fault-e2e` (Playwright kills the page mid install/restore/commit/save → honest reopen).
- **bench: instant-preset `pick→preview-live` metric with stage attribution.** `pnpm bench` gains a third phase (artifact schema v2): boots `--presets` instant presets (default `project-files,typescript-ls`) via the deep-link and records navigation→preview-LIVE median with per-run stages (`interactiveMs`, page-observable `viteReadyMs`); npm install is NOT in the path (baked snapshots). All runs must go live or the preset records `unmeasured` (no partial medians); `--presets none` records an explicit skip. CI smoke runs one JS preset and requires it to MEASURE (an `unmeasured` instant preset on a healthy prod stack means the boot broke — only ms stays ungated, PB-6). The committed `perf/benchmarks.json` is schema v2 and records this phase explicitly; the current production `auto` artifact used `--presets none`, so it records the phase as `skipped`.
- **Cold-start + npm-install benchmark harness (`pnpm bench`, `docs/backlog/perf/cold-start-and-install-benchmark`).** A zero-dep timing runner (`tools/perf/bench.mjs`) drives a headless Chromium tab (Playwright — already a devDep, not vitest `bench`) through the `?preset=real-vite&autorun=1` deep-link, median-of-N with a fresh browser context per run: (a) cold-start-to-interactive ms — always; (b) npm-install-to-first-Vite-response ms — only when `VITE_RIFTY_REGISTRY_URL` points at the deployed registry proxy (D-004), else recorded `requires proxy` (never silently skipped). Emits the committed `perf/benchmarks.json` a launch figure can cite (measured median, conservatively rounded up). A CI smoke gates on the harness PRODUCING a well-formed artifact — cold-start measured + the install number recorded — NOT on absolute ms (wall-clock is noisy on shared CI; PB-6). The pure aggregation core (median / conservative round-up / artifact schema) is RED-first unit-tested. When `VITE_RIFTY_RESOLVER_URL` is ALSO set, (b) runs TWO passes on the same port — a standard baseline (no resolver) then the eddy fast path — and nests the standard baseline + a measured `speedupX` under the eddy metric; a discarded warm-up run per install pass keeps the median steady-state (the first hit pays a one-off dev-server/proxy-connection cost a deployed warm server never re-pays). First real-browser measurement (live `registry.rifty.dev` + `eddy.rifty.dev`, `real-vite` preset, warm, median-of-5): standard **4284ms** → eddy **2517ms** = **1.70×** (committed to `perf/benchmarks.json`).
- **Eddy — opt-in fast npm install (ADR-0182).** New `@riftydev/eddy` design: an opt-in server that runs rifty's OWN resolution (imports `@riftydev/npm-client` — one algorithm, no drift) and returns one artifact (a v3 lockfile + the bundled compressed tarballs); the client pre-seeds its tarball cache + writes the lockfile, then the EXISTING lockfile fast path installs in one round-trip, collapsing both the latency-bound packument and tarball waterfalls (~100 round-trips → 1 POST). The ~6x (~4s → ~0.6s) was a Node/sandbox model; the first REAL-browser measurement (harness above, warm h2) was **1.70x** (standard 4284ms → eddy 2517ms) — the metric shares the ~vite-boot and the standard baseline rides a warm-proxy h2 connection, not the 4s cold path. Getting there also fixed a client bug where the lockfile fast path did not replay shadow/user overrides, so eddy's pre-seeded lockfile threw `EBROKENLOCK` on every override package (`vite` → esbuild included) — see `@riftydev/npm-client`. ADR-0182 records variant B (lockfile + compressed-tarball bundle; extracted-tree rejected), bounded staleness (TTL≤30min + `prefer-online` + as-of stamp = npm's own freshness model server-side), and supersedes `cold-npm-install-speedup`'s former `server-side-closure-resolver` + `bundled-popular-subgraph-metadata` draft items after measurement + adversarial verification.
- **Cold npm-install speedup backlog — 1 epic + 4 items.** `docs/backlog/epics/cold-npm-install-speedup`: the cheap, always-on, no-infra levers for the STANDARD install path. `npm-client/abbreviated-packuments` (corgi `Accept` header — cuts metadata BYTES ~2.5x; measured latency-bound so ~nil wall-time on a normal link, kept as a free bytes/parse win for slow/metered links), `perf/cold-install-metadata-reprofile`, `npm-client/persisted-packument-store`, `perf/install-transport-tuning` (HTTP/3 only — raising the fetch semaphore is browser-inert: one coalesced h2 connection per origin). The structural wall-time win moved to eddy (ADR-0182). Rejected levers (global OPFS CAS, ETag/304, brotli, worker-offload decompress, OPFS write consolidation, streaming SRI) recorded as out-of-scope. Sourced from a 2026-06-27 deep-research pass over `@riftydev/npm-client`.
- **Promotion / GTM backlog — 4 epics (3 ready, 1 draft) + 9 items (8 ready, 1 draft).** New `docs/backlog/epics/` for the developer-adoption push: `open-auditable-launch` (the discovery Show HN), `webcontainers-alternative-search-slot` (the verifiable compare page), `wasi-in-browser-showcase` (the one uncontested capability) — all `ready`; and `open-bolt-ai-sandbox-demo` (open client-side AI-sandbox reference) kept `draft`, since its live-preview path needs the IRREVERSIBLE `public-api-ai-agent-exec-preview` API (no ADR yet). Each maps to the product work it needs — launch deep-link, measured cold-start/npm-install benchmark, README wedge rewrite, publish `@riftydev/git`+`@riftydev/ts-language-service`, `rifty.dev/compare`, `examples/` AI-sandbox demo (draft), clickable WASI preset, standalone WASI example, `rifty.dev/blog` — and links the existing `toolchain-build/compat-matrix-test-result-sink`. Sourced from `docs/research/open-webcontainers-alternative-2026-06.md`.

### CI

- **e2e globalSetup absorbs the cold dev server's dep-optimize page reload.** The
  suite's FIRST spec against a cold `pnpm dev` (fresh runner / cleared
  `node_modules/.vite`) raced vite's dep-optimize full-page RELOAD (dev-only; a
  prod build never reloads): the reload landed mid-starter-pick, the reloaded app
  re-opened the chooser, and the spec waited 2 min for a boot that never started —
  the `cli-report` "boot output never appearing on first attempt" flake, and its
  fallout failed the next dev-server spec. Reproduced deterministically by
  clearing `.vite`; one throwaway page load in `tests/e2e/global-setup.ts` now
  absorbs the optimize cycle before any spec runs (a warm cache pays one fast
  page load). Engine-aware: the setup launches the first available engine
  (chromium → firefox → webkit) — the cross-browser workflow installs only its
  matrix engine, so a hard chromium dependency would have crashed the
  firefox/webkit jobs; no engine at all fails loud.
- **`pnpm bench` refuses non-instant and unknown presets.** `--presets` accepted
  any id, but `presetBootToPreviewLiveMs` promises an INSTANT boot (no npm
  install in the path) and the deep-link silently falls back to the default
  preset on a typo — a from-scratch preset (`real-vite`) or a misspelled id
  would have measured a lie under the requested name. The harness now fails the
  preset loud (recorded `unmeasured` + note) when the boot echoes `npm install`
  or the page warns about an unknown preset id; verified behaviorally
  (`--presets real-vite,no-such-preset` → both `unmeasured` with honest notes).
  The aggregation CORE also enforces completeness now: a preset sample/stage set
  shorter than `runs` degrades to `unmeasured` (contract in `aggregate.mjs`, not
  only harness discipline; RED-first unit).
- **`chromium-light` e2e serialized in CI to kill the dev-server contention flake.** On the shared CI runner, ≥2 light-lane specs cold-booting a Vite-WASI dev server (owner + dev-server child + Rolldown WASI pthread pool) concurrently starved the owner worker (0 `emitChunk`, ~15s owner-RPC timeout), so the terminal-readiness poll timed out on a random spec subset (also red on `main`). The light lane now runs `--workers=1` **in CI only** — reproduced locally at `--workers=16` (16 fail) vs `--workers=1` (all pass); the heavy lane already proved single-boot-at-a-time is reliable. Local runs keep parallel (beefy machines don't oversubscribe). Re-enabling light parallelism for speed would need the owner to survive concurrent boots. Closes the `light-lane-dev-server-boot-contention-flake` backlog item.
- **e2e lanes run as parallel matrix jobs, not sequential steps.** `e2e-chromium`
  is now a `matrix: lane: [heavy, light, prod]` (separate runners) instead of one
  job running the three lanes back-to-back. e2e wall-clock becomes `max(lane)`
  instead of the sum; separate runners also remove heavy↔light contention
  entirely (each lane gets a dedicated machine). `fail-fast: false` so one red
  lane doesn't cancel the others; report artifacts are per-lane
  (`playwright-report-<lane>`).
- **Scoped Playwright CI serialization to the heavy specs — light lane runs in
  parallel again.** Replaced the global `workers: CI ? 1` (which serialized the
  whole e2e suite) with two chromium lanes: `chromium-heavy` (TS-LS / fullstack
  cold-boot specs, run serially with `--workers=1`) and `chromium-light` (the
  remaining ~29 isolated specs, default parallel). CI runs them as separate
  steps so a heavy cold-boot never contends with the light lane — the contention
  that forced `workers=1` (heavy specs starved each other across files even with
  in-file `describe.serial`). Resolves backlog
  `process-meta/playwright-ci-worker-scope`.
- **Cache the Playwright browser binary in CI.** `ci.yml` + `ci-cross-browser.yml`
  cache `~/.cache/ms-playwright` keyed by the resolved Playwright version, so a
  version bump busts it but normal runs skip the uncached CDN download (only the
  apt system deps re-run on a hit). Also fixed the cross-browser chromium row
  (`test:e2e:` → the two-lane `test:e2e`).
- **Fail-fast `maxFailures` on CI e2e.** `playwright.config.ts` stops after 12
  failures, `playwright.prod.config.ts` after 2 — a broadly-broken run no longer
  burns every cold-boot cycle before going red.
- **Public npm registry pinned — no more corporate-mirror lockfile poisoning.** Root `.npmrc` now sets `registry=https://registry.npmjs.org/` so a contributor's mirror `~/.npmrc` (e.g. `registry=https://<internal mirror>`) can no longer leak `tarball:` URLs into `pnpm-lock.yaml`. Prevents the poison at the source — beats the user/default registry + `npm_config_registry`. A scoped (`@scope:registry=`) or `--registry=` override could still poison the lock, but then CI's `pnpm install --frozen-lockfile` fails on the mirror host and blocks the PR, so no extra lockfile guard is warranted.
- **`pnpm pr:check` — one parallel per-PR gate.** New `tools/checks/pr-check.mjs` runs lint, typecheck, build:libs, check:arch, parity/e2e coverage, backlog/refs checks, and unit + parity concurrently with a buffered pass/fail summary; exit ≠ 0 on any failure. `test:e2e` stays separate (its playwright workers + vite server starve the timing-sensitive parity checks when co-scheduled); CI keeps its own e2e job.
- **`pnpm check:arch` (dependency-cruiser) replaces `check:deps` (madge) and folds in `check:isolation`.** One ruleset (`tools/checks/arch-rules.cjs`) enforces layer top-down direction (previously UNENFORCED — madge caught only cycles, not reverse edges), no cycles, no foreign `src/internal/*`, and solid-js only in playground (D-002). Unlike madge it honors `@riftydev/*` subpath `exports`, so cross-package subpath edges are visible (madge silently skipped 29). `madge` dropped; `no-solid-outside-playground.mjs` removed. Resolves backlog `process-meta/directional-layer-boundary-check` + `process-meta/madge-subpath-exports-cycle-blindspot`.
- **Netlify playground deploys.** GitHub Actions deploys pushes to `main` to
  production and same-repo PRs to stable `pr-<number>` preview aliases, with
  the latest preview URL written back to the PR.

### Changed

- **Playground editor initial tabs are preset-owned ordinary files.** Removed the
  hardcoded special program tab: presets now declare the ordered file tabs opened
  at boot, `src/main.js` closes/reopens like any other file, and Files/GIT
  status follows editor writes through the same owner-backed path.
- **Backlog refine→ready model + `rifty-refine` skill.** Items/epics now carry `draft|ready` status (epics also `in-progress`); closure = delete-on-done (git history is the record). `ready` = a contract an implementer can't close with an approximation — `## Acceptance` / `## Parity cases` / `## Out of scope` (loud-throw) / `## Decisions`, enforced by `backlog:check`. New `docs/backlog/epics/` — a user-value umbrella over items, cross-area, with an end-to-end user scenario as its acceptance. Manual `rifty-refine` skill brings a piece of value to `ready` (deep analysis vs code/ADRs/Node, grill-on-scenarios until scope is sharp, ADR-before-ready for irreversible forks). Migration: 220 items `active|parked|blocked` → `draft`; 16 `shipped` deleted. Recorded in `AGENTS.md` + `docs/process/decision-workflow.md` (process change, not an ADR, per repo convention).
- **Production npm registry proxy emits CDN-ready cache headers (ADR-0176).**
  Yandex Caddy config now marks tarballs immutable for one year and packuments
  short-lived (`max-age=300`, `stale-while-revalidate=86400`) with `Vary:
  Accept`, keeping the proxy payload-transparent while enabling a CDN/cache in
  front of it. CDN/DNS rollout remains a confirm-first infra action.
- **Git PR #78 review follow-ups.** Tightened annotated-tag commit-ish peeling, revision/path ambiguity refusals, apply runtime conflict handling, stash identity preservation, merge-show/ls-remote behavior, selected success output, and the public git compat claims.
- **TS language service now requires project-owned TypeScript (ADR-0177).** The
  service no longer falls back to rifty's vendored compiler when
  `node_modules/typescript` is absent; missing or broken workspace TypeScript
  fails loudly. The playground surfaces init failures in Problems, and the
  TypeScript starter owns its `typescript` devDependency plus snapshot.
- **Kernel server-process model (`serve`) — ADR-0143 "D" phase P1 (ADR-0144).** The kernel gains a `serve` spawn flag so a long-lived owner-worker is NOT reaped when its entry settles cleanly (`finalizeWorkerEntry`); the real-vite preview owner drops its `await new Promise<never>(() => {})` keep-alive hack. First landed phase of the ADR-0143 owner-worker execution model (one worker owns `node_modules` + runs the shell/CLI/`execSync` in-realm, PAGE = viewer — retiring the bin-worker ENOENT class). Phased plan + status: `docs/backlog/shell/d-owner-worker-milestone.md`.
- **Kernel server-process model (`serve`) — ADR-0143 "D" phase P1 (ADR-0144).** The kernel gains a `serve` spawn flag so a long-lived owner-worker is NOT reaped when its entry settles cleanly (`finalizeWorkerEntry`); the real-vite preview owner drops its `await new Promise<never>(() => {})` keep-alive hack. First landed phase of the ADR-0143 owner-worker execution model (one worker owns `node_modules` + supervises shell/CLI/`execSync` execution, PAGE = viewer — retiring the bin-worker ENOENT class). Phased plan + status: `docs/backlog/shell/d-owner-worker-milestone.md`.

### Fixed

- **Node parity runner `exec-sync` mode preserves missing-child `ENOENT`.** The
  synchronous in-realm harness now checks the VFS mirror before loader-running a
  child, so `execSync('node missing.js')` surfaces `ENOENT` through the same
  binary-frame path as the runtime handler instead of being flattened to
  `ECHILDFAILED`.

### Documented

- **PR #76 review honesty fixes.** Diagnostics in the TS language-service compat
  matrix are downgraded to `⚠️` until diagnostic tags/related information are
  parity-covered, and the C1-C6 follow-up gaps are now explicit backlog items
  with code seams.
- **TS language service honest hard ceiling reached except explicit parked backlog (ADR-0166/0177).** The generated compat matrix `docs/public/compat/ts-language-service.md` now reflects the delivered browser-achievable `ts.LanguageService` surface: core diagnostics/navigation/editing plus refactors, decorations, call hierarchy, on-type formatting, workspace TypeScript, raw + encoded classifications, full `getNavigateToItems` parameters, `toLineColumnOffset`, lifecycle cache/dispose, emit, supported-code-fix inventory, and long-tail editor helpers. ✅/⚠️ rows are parity-checked against the real selected TypeScript compiler where they claim TS parity and exposed through engine/protocol/client; Monaco providers are wired where standalone Monaco exposes a provider shape. Parked, not fake-✅, backlog rows: interactive inlay label parts, encoded classification format variants, and custom UI for interactive/post-edit-rename refactors. True ceilings stay explicit ❌: `applyCodeActionCommand` package-install side effects, code lens, non-TS/JS native LSP, and non-cloneable compiler object graphs (`getProgram`, `getCompletionEntrySymbol`).

- **git over VFS (isomorphic-git) backlog sharpened to an honest tight-contract item.** `docs/backlog/shell/git-command-isomorphic.md` rewritten from a thin sketch into a hard contract: verified isomorphic-git ceiling (canonical-object SHA fidelity = parity anchor; smart-HTTP-only — SSH/`git://`/dumb-HTTP throw; GitHub/GitLab/Bitbucket CORS-blocked so clone/push need an env-config corsProxy + `onAuth`, never hardcoded; rifty egress is CORS-bound host `fetch`), explicit loud-throw boundary, pre-resolved decisions, acceptance gates that forbid partial merge, and a parity oracle via ADR-0093 frozen golden fixtures + deterministic commit-SHA equality (NOT a live `git` spawn). Placement: new `@riftydev/git` capability package (analogue of npm-client), IRREVERSIBLE → its own ADR, gated on M12.
- **Bin/shell + `execSync` worker-VFS transport decided → D (owner-worker), ADR-0143.** Resolves why an installed CLI (`cowsay`) ENOENTs from the shell: the spawned worker passes its own empty `MemoryFsSync`; the shell's `node_modules` live in PAGE memory (no shared OPFS). Fork B (SAB fs-proxy to PAGE) vs D (single owner-worker holds files + execution, PAGE = viewer) settled as **D** — milestone-scale, IRREVERSIBLE, gated on a kernel server-process model (ADR-0077 follow-up). Premises re-verified; ADR-0137's wrong root-cause sentence corrected in place; `node-entry-bootstrap.ts`'s stale "SAB-backed sync mirror" comment fixed. Verified finding folded in: the `execSync` entry-kind flip is NOT a safe standalone increment (it regresses the passing COI e2e `tests/e2e/execsync-sab.spec.ts`) — it lands WITH D. Pre-ADR analysis is folded into ADR-0143; the historical shell `.bin` backlog is closed.
- **Agent rules unified for Codex + Claude Code.** `AGENTS.md` is the single binding rules file; `CLAUDE.md` is now a symlink to it. Both cut to the binding minimum; vision/layers moved to `docs/ARCHITECTURE.md`, test pyramid + new minimal-mocks policy to `docs/process/testing.md`, full reversibility checklist + subagent budget grafted into `docs/process/decision-workflow.md`. New hard rule: every found bug/problem gets a regression test (failing before the fix) — no fix without its test.
- **M12 roadmap milestone + backlog: AI-first IDE for Node projects.** `docs/ROADMAP.md` gains M12 — an in-browser AI coding agent on the embeddable Pi harness (`@earendil-works/pi-agent-core`) over the M11 sandbox contract; only external dep is an OpenAI-compatible endpoint; AI lives outside rifty as a `@riftydev/*` consumer; reclaims the M12 slot from the dropped opencode-facade exploration (native-spawn tool layer = browser ceiling). New backlog: `distribution/ai-ide-pi-agent-harness` (+ `ai-agent-subagent-orchestration`, `ai-ide-product-ui`), `toolchain-build/ts-language-service`, `shell/git-command-isomorphic`. AI-agnostic capabilities (TS language service, git over VFS) land in rifty; the agent/prompts/bindings/UI stay in the consumer. Deduped against M11 (the AI-agent sandbox contract, IDE-kit EPIC C/D/E, shell grep/find, node/`.bin` commands already exist/tracked).

### Packaging

- **All 10 `@riftydev/*` libraries (+ `@riftydev/shadow-registry`) are now publishable to npm (ADR-0070).** Each package gains a `tsup` build (ESM + bundled `.d.ts` in `dist/`), a `publishConfig` pointing the published `main`/`module`/`types`/`exports` at `dist/` while the in-repo `exports` stay on raw `./src/*.ts` (dev/HMR loop unchanged), plus `version`/`license`/`repository`/`keywords`/`sideEffects`/`files`. `private` dropped. Source of truth: `tools/publishing/sync-publish-config.mjs` (`pnpm sync:publish`); release on a `v*` tag via `.github/workflows/release.yml`. `@riftydev/runtime-wasi` gains a `./worker-entry` subpath; `@riftydev/runtime-js` drops the unused `acorn-walk` dep. Verified by packing all 11 and importing them from a clean npm consumer. See `docs/PUBLISHING.md`.
- **Umbrella `@riftydev/sdk` package — one-install front door (ADR-0071, EPIC B).** A 12th publishable package (`@riftydev/sdk`): subpath re-exports of every layer (`@riftydev/sdk/vfs`, `@riftydev/sdk/io`, `@riftydev/sdk/kernel`, `@riftydev/sdk/runtime`, `@riftydev/sdk/wasi`, `@riftydev/sdk/net`, `@riftydev/sdk/npm-client`, `@riftydev/sdk/shell`, `@riftydev/sdk/terminal`, `@riftydev/sdk/service-worker`, kept external so singletons stay shared), a framework-free `createSandbox()` boot façade, and `checkCapabilities()`. The workspace root package is renamed `rifty` → `rifty-workspace` to free the name.
- **Releases are now tokenless via npm OIDC trusted publishing.** `release.yml` drops the `NPM_TOKEN` secret entirely and publishes with `id-token: write` + provenance; `packageManager` pinned to `pnpm@11.5.2` (11.0.x 404s on OIDC). First publish of each new name still needs a one-time token (npm can't attach trust to a package that doesn't exist yet); every release after is tokenless. See `docs/PUBLISHING.md`.
- **Local pnpm bootstrap tolerates stale registry mirrors.** CI still uses the
  exact `packageManager` pin, while local commands warn and continue with a
  compatible pnpm 11.x instead of trying to download `@pnpm/exe@11.5.2` from a
  user-level registry mirror that may not have synced it yet.

### Documented

- **ADR-0316 decides retirement of the ADR-0047 vendored esbuild WASI carrier.** The exact
  preview1 package remains an explicit conformance/showcase guest with pinned
  provenance; product esbuild has one registry-attested
  `esbuild-wasm@0.28.0` authority. The cutover must remove the checked-in blob,
  fetch script, bindings, transform export, and preview1 alias/overlay.
- **ADR-0311 decides removal of the public host-supplied esbuild WASM URL.**
  The builtin registry recipe owns acquisition and attestation; hosts continue
  resolving Worker, service-worker, and unrelated WASM deployment assets.
- **ADR-0316 retires the ADR-0047 vendored esbuild WASI carrier.** The exact
  preview1 package remains private conformance proof for `runWasi`; product
  esbuild now has one registry-attested `esbuild-wasm@0.28.0` authority, and
  the checked-in blob, fetch script, bindings, transform export, and preview1
  alias/overlay are removed.
- **ADR-0049 — WASI `cwd` option + `AT_FDCWD`/directory-open semantics (promotes Q-2026-05-27-003).** Running esbuild through `runWasi` forced the preopen/cwd API: `WasiOptions.cwd?: string` (Option A), `AT_FDCWD` resolution, directory-open in `path_open`, `fd_readdir` → `E_NOTDIR` on a file fd, and a wired stdin reader. Public-API change in `@riftydev/runtime-wasi`.

### Added

- **Git capability hard-ceil pass.** `@riftydev/git` and the shell `git` builtin
  now cover the achievable local-agent porcelain cluster on top of isomorphic-git:
  reset, parent revspecs, staged/HEAD/ref diffs, show, tag, remote/ls-remote,
  clean merge/cherry-pick/stash flows, and index-aware rm/mv. The git backlog
  item is closed; remaining absences are explicit compat ceilings in
  `docs/public/compat/git.md`.
  The 2026-06-23 adversarial pass regression-locks `diff HEAD <path>`, unborn
  `diff --cached`, `log -- <path>`, `reset --hard` worktree removals,
  `show <commit>` patch output, `stash@{n}`, loud `stash -u`,
  `ls-remote <remote>`, and `rm`/`mv` data-loss guards.
  The review fix-pass closes the remaining silent/partial edges: strict extra
  operands for remote/checkout/switch/merge/cherry-pick/network verbs,
  all-or-nothing `rm`, preflighted `mv`, diff pathspec parity, directed
  unsupported revspec ceilings, `log -n 0`/format ceilings, and blob-oid
  `show REV:path`.
  The usability phase adds repo-subdirectory pathspec translation,
  `diff --name-only|--name-status|--stat`, `ls-remote --tags/--heads`,
  clone `--no-tags`, fetch `src:dst` + tag/prune flags, and push single
  refspec/delete/`--tags` parsing; multi/wildcard refspecs stay loud ceilings.
  The clean patch/revert phase adds all-or-nothing `git revert <commit>` for the
  clean single-parent case and `git apply <patch-file>` / `git apply -` for clean
  text unified diffs over the VFS worktree. Conflict/sequencer/3-way/index/
  binary/rename/mode/mailbox forms are explicit `NotImplementedError` ceilings,
  never partial silent behavior.
- **git over the VFS (`@riftydev/git`, ADR-0167).** New tier-0 package + a shell `git` builtin + SDK `@riftydev/sdk/git`: git on isomorphic-git over the Memory VFS. Offline porcelain (init/add/status/commit/log/diff/branch/checkout) is byte-faithful to canonical git — a commit with fixed identity/dates yields the **identical 40-hex SHA-1** as real git (`commit-sha-parity.test.ts`); `status --porcelain` + `log --oneline` are byte-exact vs git 2.50.1 frozen golden fixtures. Network (clone/fetch/pull/push) routes over rifty's `node:http` egress with a D-004 env-config corsProxy (`RIFTY_GIT_CORS_PROXY`) + `onAuth`; a real `git http-backend` clone is integration-tested end-to-end (`network.integration.test.ts`). The browser ceiling throws loud, never stubs: ssh/`git://`/dumb-HTTP → `NotImplementedError('git.transport.*')`, cross-origin-without-proxy → `git.cors`, unimplemented git subcommands → exit 128. Compat: `docs/public/compat/git.md`.
- M0 Foundation: pnpm workspace, TypeScript strict, Biome, Vitest, Playwright (three engines), GitHub Actions.
- Playground app (Vite + SolidJS) with Monaco editor and xterm.js terminal, COOP/COEP cross-origin isolation, Run button.
- Service Worker skeleton, runtime-js worker entry stub.
- ADRs 0001–0008 (decisions D-001 through D-007).
- M1 JS Execution: Worker REPL, console capture, stdout/stderr streaming with colors, capabilities detection, traceback, `.reset`.
- M2 Modules: VFS interface + memory backend, unified resolver (CJS+ESM), CJS loader with cycle handling, ESM loader via `es-module-lexer` with live bindings and top-level await, dynamic `import()`, CJS↔ESM interop.
- M3–M9 (already shipped earlier; see TASKS.md for the verified acceptance).
- **M10 Real Tooling foundations:**
  - `fs.watch` and `fs.watchFile` (polling-based; tracked as ⚠️ in compat-matrix). 8 conformance tests covering rename/change events, EventEmitter interface, directory-watch filename reporting, `unwatchFile`, idle-no-fire.
  - `@riftydev/net` `WebSocket` + `WebSocketServer` + `WebSocketConnection`: in-process URL-routed duplex with `'open'` / `'message'` / `'close'` semantics matching the browser / Node `ws` API surface; `broadcast` for HMR. 5 conformance tests.
  - `@riftydev/shell` package: tokenizer (quotes, env-assignments, redirection), built-ins (`pwd`, `cd`, `echo`, `ls`, `cat`, `mkdir`, `rm`, `env`, `touch`), `>` / `>>` redirection, custom command registration, exit codes. 13 unit tests.
  - `@riftydev/service-worker` preview bridge: `installPreviewInterceptor` (SW side) + `setupPreviewBridge` (window side) for routing `/preview/<port>/*` fetches into the runtime's port registry over `MessageChannel`. 3 unit tests on the URL matcher.
  - `examples/vite-like-dev`: tiny Vite-equivalent dev server demonstrating the M10 vision end-to-end — serves HTML/JS from VFS over `@riftydev/net.http`, watches files via `fs.watch`, emits HMR over `WebSocketServer`, injects an HMR client into the served HTML. 3 integration tests.
  - Playground: `PreviewPanel` iframe component, `Dev Mode` toggle in `App.tsx`, editor↔VFS sync wired via `useRuntime.writeFile` and the dev-mode adapter.
  - `runtime-js/host`: `RuntimeController.writeFile(path, content)` for pushing editor edits into the in-Worker VFS.
  - `@riftydev/vfs` `OpfsFsSync` (ADR-0013) + `detectVfsBackend()`/`initBackend()` boot helpers: synchronous OPFS file ops via `FileSystemSyncAccessHandle` in a Worker realm; directory ops throw `NotImplementedError` (handled via paired `OpfsVfs`). Browser e2e persistence round-trip deferred to M11 follow-up.
- **M11 Vite-in-Worker (ADR-0043, supersedes ADR-0025 for the Real Vite path):**
  - `@riftydev/net`: new `cross-realm/preview-port.ts` module ships `previewPortChannelUrl(port)`, `serveCrossRealmPreview(port, dispatch)`, and `bridgeCrossRealmPreview(port, opts?)` over `BroadcastChannel` (same primitive as the HMR bridge). 6 unit tests cover GET round-trip, 4 KiB POST body preservation, worker-side throw → 502, and timeout → 502. Exported from the package index.
  - `apps/playground/src/glue/vfs-write-port.ts`: page→worker VFS write mailbox (`sendVfsWrite` / `serveVfsWrites`) so editor edits in the page realm hit the worker's local `syncMirror()`. 5 unit tests.
  - `apps/playground/src/workers/real-vite-bootstrap.ts`: new worker entry that boots Vite inside the kernel-spawned Real Vite worker. Installs `Buffer`/timer globals on the worker realm (no leakage onto the page's `Promise.prototype.then`), seeds the project, runs the npm-client install, overlays the esbuild/rollup-native shims, hosts the HMR `BridgedWebSocketServer`, opens the cross-realm preview + VFS-write bridges, starts `vite.createServer`.
  - `apps/playground/src/glue/realVite.ts`: rewritten to `globalProcessManager.spawnWorker(...)` the bootstrap, wire the page-side `bridgeCrossRealmPreview` into the `@riftydev/net` registry, pump worker stdout/stderr into the playground terminal, and forward `updateEntry(content)` over the VFS write port. Gated on `isSabIpcSupported()`; throws `NotImplementedError` otherwise.
  - ADRs: new ADR-0043. Cross-references: ADR-0025 status header points at ADR-0043 as the Real Vite superseder; ADR-0011 status header notes A-026 landed; ADR-0017 M12 scope expanded to include the new preview-port bridge in the BroadcastChannel→MessagePort swap.
- **M11 nested-install diamond regression test (ADR-0042, ADR-0021):**
  - `tests/integration/nested-install.test.ts` exercises first-wins-flat + nest-on-conflict end-to-end via real `.tgz` bytes (`debug@4.4.1`, `ms@2.1.3`, `ms@2.0.0`) plus one synthesized wrapper (`diamond-conflict-parent@1.0.0`, MIT, 613 B). Mirrors the live express conflict; asserts placement on disk, the duplicate `(name, version)` entries in the result set, and the npm-v3 lockfile keys carrying the install path. Pre-2026-05-27 this scenario was covered only by `express-live.opt-in.test.ts`, which CI skips by default.
  - `tests/integration/fixtures/registry/`: added `ms-2.0.0.tgz` (2.9 KB), `debug-4.4.1.tgz` (13.4 KB), `diamond-conflict-parent-1.0.0.tgz` (613 B) plus their per-version manifest JSON. `local-registry.ts` now picks the highest semver across vendored entries for `dist-tags.latest` instead of "last entry wins" so multi-version coexistence stays correct.
  - `tools/integration-fixtures/diamond-conflict-parent/`: source files for the synthesized wrapper (README documents the manual `npm pack` re-flow; the broader `refresh.ts` script for live-registry tarballs remains on the M11 backlog per ADR-0021).
