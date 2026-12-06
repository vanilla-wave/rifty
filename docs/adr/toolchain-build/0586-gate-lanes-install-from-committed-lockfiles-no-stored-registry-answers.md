# ADR 0586: Gate lanes install from committed lockfiles; no stored registry answers

Status: Proposed
Date: 2026-12

> TL;DR: in a lock lane `/npm-registry` serves only tarballs that a committed lock names (fetched and integrity-checked at lane start) plus a committed 4-name allowlist of packuments (three shadow substitutes and one optional dependency of a substitute); any other registry request is a loud red naming the key and the test. Nothing is recorded or stored but lockfiles in git. Resolution on live metadata moves to a nightly run.

## Context

Live registry drift was the one PR-gate red no code change causes (C2: a transitive `@babel/runtime` moved a pinned module count; 14 heavy attempts / 37 runner-h after the draft gate). The unmerged #538 (its draft ADR, never indexed) replayed recorded registry answers from a release store. The user, 2026-12-06: «хранить снимки не кажется мне стратегически правильным решением»; «в целевой картине нужно периодически гонять набор тестов и все. Условно каждую ночь npm vs мы»; on "gate lanes install from a committed lockfile, only immutable tarballs fetched with a hash check, nothing stored but lockfiles in git, live resolution checked only nightly": «я бы сказал, что пока так». This ADR replaces that draft.

Measured (#538 author's probe, 2026-12-06): 627 mutable answers read by 89 tests in 6 lanes; with npm's lock ordinary installs make zero packument requests (12 scenarios), as do native `npm ci` / bare `npm install`; rifty's lock likewise, except a root `optionalDependencies` entry skipped on the platform (`fsevents`: 1 packument, npm's lock of the same tree 0 — `q1b.tsv`; backlog `npm-client/lockfile-fast-path-failed-optionals`); `npm install X@exact` on a locked project asks one. Shadow substitutions under an npm lock ask the substitute's packument; under rifty's lock on a clean VFS they fail `EBROKENLOCK` by decision (ADR-0335/0346/0361). Rifty verifies a lock's integrity on replay of an ordinary package (`EINTEGRITY`, `packages/npm-client/src/installer-pipeline.test.ts` "lockfile fast path … after a cache wipe").

Mechanism sweep (fault-classes §Class-kill): registry stand-ins today — `tests/integration/fixtures/local-registry.ts` (synthesized packuments, unit), `tests/no-coi/fixtures/npm-install-registry.ts` and `tests/integration/browser-registry-fixture.mjs` (local packages, own scenarios), node-parity-runner `fixtures/npm` (lock-pinned bytes), the e2e `/__e2e-fixtures` route (seeds committed locks into a project). None sits at the `/npm-registry` boundary of the lanes; the two Vite proxies (`vite.config.ts`, `vite.no-coi.config.ts`; ADR-0005) passed through uncached. This adds one chokepoint (`tools/registry/src/registry-route.ts`) replacing both proxies, and one cache (lane-start tarballs, keyed by integrity) — distinct authority from npm-client's in-VFS tarball cache (product, ADR-0023).

## Decision

- **One switch** `RIFTY_REGISTRY=lock|live`. Each lane names its mode (`registryLaneEnv(mode)`: Playwright configs, `vitest.workspace.ts`; the bench and agent-bench say `live`). Unset off CI = `live` (a human's `pnpm dev`); unset on CI = the server refuses to start.
- **Route**: a Vite plugin (dev + preview) mounts `/npm-registry`; Node tests running a real package manager use the same route as a local registry (`registry-server.ts`). `live` = pass-through (status, headers, conditional requests: what Vite's proxy did). Upstream from `.npmrc` `registry=` or `RIFTY_REGISTRY_UPSTREAM` (D-004).
- **Lock mode**, per request (path decoded: `%2f` ≡ `/`):
  - tarball a committed gate lock names → served from the lane-start cache, bytes re-verified;
  - packument or tarball of an allowlisted package → passes live (the residue below);
  - anything else — another packument, a tarball in no lock, `/-/` API, a non-read — → `410`, `x-rifty-registry: refused-<kind>`, body naming the key and the fix, one JSON line in `RIFTY_REGISTRY_REFUSALS`.
- **Lane start** (lock mode, before the server listens): every `package-lock.json` under `LANE_LOCK_ROOTS` (`tools/registry/src/registry-mode.ts`) is a gate lock, and so is the `lockfile` field of each baked snapshot `apps/playground/public/snapshots/*.json.gz` (ADR-0135): a lock the product already commits, written by its own install, not a recorded registry answer; a snapshot without a readable `lockfile` fails lane start by name. Each registry entry a lane consumer can request — rifty's installer admits it (its native gate `nativeSupported`, `packages/npm-client/src/native-gate.ts`) or npm on the host would install it (npm-install-checks `checkPlatform` on `os`/`cpu`; `libc` ignored, over-fetch harmless) — has its tarball fetched once into `node_modules/.cache/rifty-registry/tarballs` (never committed) and checked against the lock's `integrity` (sha512/sha1). Fails as itself, before any test: `registry unavailable at lane start` (transport/5xx/429 after 3 tries, backed off), `registry tarball no longer published (404 …)` (not retried), `tarball bytes differ from the lock` (not retried), `registry too slow at lane start: n of m tarball(s) verified` (past `LANE_START_BUDGET_MS`, 60 s for the whole start, CI ≈ 16 s unfiltered; 20 s per attempt), an entry resolved outside the upstream (would leave the route), one tarball with two integrities. A corrupt cached file is refetched. Other natives are never fetched (2026-12-06: 136 of 420, 764 → 139 MB); a request for one is a `410` naming it as a native binary the lane does not prefetch, with cpu/os. Every lock-capable webServer waits the budget + its own boot (`laneServerTimeout`), so a slow registry never reads as a webServer timeout.
- **Lane reporter** (`lane-reporter.ts`, in every Playwright config next to CI's `PW_TEST_REPORTER`, which is additive): attributes each refusal to the tests running when it was logged and fails the run on any refusal, also one a test caught and survived. An upstream failure is printed as a registry outage, never fails the run by itself: in lock mode the allowlisted residue's, in live (nightly) a transport failure, 5xx or 429 (a 404 is an answer there).
- **Native package managers** (class guard, from #538): a lock lane gives children `npm_config_registry` / `pnpm_config_registry` = `http://127.0.0.1:9/rifty-lock-lane--pass-the-lane-registry-explicitly/` with 100 ms retries; inherited spellings of any case are dropped. A spawn without `--registry` fails at once naming the fix. Known limits (it catches an omitted registry, not an explicit one): `@scope:registry` in a user `.npmrc` (none on CI); an explicit `--registry <upstream>` or a child-specific `npm_config_registry` reaches live unrefused (a literal upstream is already a D-004 violation).
- **No lockfile in a product template** (§Fidelity, never a starter pin). A preset test supplies the lock; the cold install as the user gets it is nightly's.
- **No scheduled lock regeneration.** A lock changes only in a PR that needs it.

### Allowlist

`tools/registry/metadata-allowlist.json` — the declared residue of the live registry in the gate; a metadata request outside it is red. Measured 2026-12-06 (npm 11 locks replayed by rifty, clean VFS):

| Name | Why |
|---|---|
| `esbuild-wasm` | esbuild → esbuild-wasm substitution (ADR-0051): an npm lock names esbuild; replay resolves the substitute version |
| `lightningcss-wasm` | lightningcss → lightningcss-wasm (vite 8): same |
| `@rollup/wasm-node` | rollup's companion, pinned to rollup's version; asked on npm-lock replay of rollup 4 |
| `@napi-rs/lzma-linux-x64-gnu` | not a substitute: exact optionalDependency of the companion `@rollup/wasm-node@4.70.0`, absent from an npm lock of rollup |

Their tarballs pass live too (no lock names them), so an outage of the residue can still red a test — the one live input left, printed as an outage. **Kill condition**: the backlog question `docs/backlog/npm-client/shadow-pin-replay-bytes-cold-cache.md` Q1 resolves to option (b) — lock replay may fetch a substitute by the acquisition the lock already records (name, version, resolved, integrity) → the allowlist goes to empty (an inference: seeded-cache replays of those trees ask 0 packuments). Gate locks stay npm-written until then: a rifty-written lock of these trees ends in `EBROKENLOCK` on a clean VFS.

### What leaves the PR gate for nightly

Lane by lane, as each lane's tests are converted (sequence below); the nightly workflow runs the same lanes live and without test-supplied locks (§Nightly).

- By test (a lock would change the subject), tagged `@registry-nightly`: out of the gate (`grepInvert` in `playwright.config.ts` / `playwright.browser-unit.config.ts` unless `RIFTY_NIGHTLY=1`), run by nightly's `browser-unit-chromium` and `e2e-chromium` jobs:
  - `npm-override-bare-version.spec.ts:66`, `owner-shell-cowsay.spec.ts:35`, `owner-snapshot-restore-exec.spec.ts:79` — resolution is their subject.
  - `child-fs-in-realm-lane.fault.spec.ts:408` — asserts the upstream's own 404 for a missing name; split from the protocol-corruption fault test (`:337`), which stays in the gate.
  - `sass-network-measurement.spec.ts:148` — measures all cold-install registry bytes, packuments included.
  - `sass-vite-contract.spec.ts:602` — trims live packuments to the oracle's versions; asserts the lock a fresh install writes.
  - `workbench-playground-companion.spec.ts:129` — rifty rewrites a seeded, up-to-date npm lock, so the scratch goes dirty: a fidelity gap (backlog `npm-client/npm-project-metadata`), not a lock-lane property. Its write-races-session-close / owner-liveness property leaves the gate with it (no other gate test races a file write with Scratch close); back when the backlog item lands.
  - `esbuild-vite-contract.spec.ts:1492` — fresh resolution honouring the `@napi-rs/wasm-runtime` override is its subject; a lock already pins `1.1.6`, so a lost override stays green.
- In the gate through the allowlist: `esbuild-vite-contract.spec.ts:1376` (resolution of unresolvable `esbuild@999.0.0`; reads live metadata only via the allowlisted `esbuild-wasm` packument). Moves to nightly when the allowlist's kill condition is met.
- By job: the packed isolate-host consumer's fresh resolution of the packed package's deps (live `packed-consumer.test.ts`), nightly's `isolate-host-packed-consumer`.
- By behaviour: fresh resolution of ranges and dist-tags against live packuments; presets' cold install as the user gets it (25 preset tests run in the gate on a test-supplied lock); native oracles' resolution of a named install. Unit/integration resolution tests on synthesized packuments stay in the gate.
- Each conversion PR lists here what it moved; a test whose subject a lock would change is listed, not converted.

### Sequence

1. This PR: route, modes, guard, reporter, fault tests, ADR. Every lane names `live` — nothing is red-on-metadata before its tests are converted.
2. One PR per lane — browser-unit, no-coi, prod + hosted with the preset-lock mechanism, e2e, Node (native-npm oracles) — each converts its tests, adds their locks under `LANE_LOCK_ROOTS` and flips its lane to `lock`.
3. Nightly workflow before the PR that removes the three resolution tests from the gate: one PR (browser-unit flips to lock, the 8 tagged tests leave).

### Nightly

`.github/workflows/nightly.yml`, `17 22 * * *` (22:17 UTC: 7-day CI-creation histogram, 21–00 UTC 2–5 runs/h vs 35 at 04 UTC). Jobs as `ci.yml` names and shards them: `browser-unit-chromium` (6), `no-coi-chromium` (2), `e2e-chromium` (1: `--grep @registry-nightly --retries=0`, both chromium projects), `isolate-host-packed-consumer` (1 file); workflow env `RIFTY_REGISTRY=live` (wins over a config's mode: `??=`), `RIFTY_NIGHTLY=1`. The switch: `registryLock()` returns the lock only when `RIFTY_REGISTRY=lock`, else nothing is seeded (fresh resolution, as the user gets it); `no-coi-pdf-text` in live runs its pre-lock named installs (native `npm install <spec> --prefer-online`, rifty `npm install <spec>`). A red test is filed by flake-sentry as `nightly:<test id>`, a red job without test ids as `nightly:job:<job>`; a failing test the reporter names as running during an upstream outage as the job's one `nightly:job:<job>:registry-outage` (other failing ids as themselves); no **fix first** (the nightly holds nothing); closed by hand with a pointer, reopened by the next red night (`docs/process/rules/flake-incidents.md` §Nightly reds). A `nightly` job (`GITHUB_WORKFLOW`) without `RIFTY_REGISTRY=live` and `RIFTY_NIGHTLY=1` fails at lane start (`registryLaneEnv`): it would replay the gate's locks or drop the tagged tests, green.

## Consequences

- Registry drift cannot red a PR whose lanes are in lock mode; it shows in the nightly run (compat ⚠️ + backlog when real).
- A gate lane proves trees its locks pin; whether the product resolves the same tree today is nightly's question, not the gate's.
- A new test that installs without a lock, or a dependency added without updating a lock, is red on its PR naming the key and the test.
- Lane start reads the registry for immutable tarballs only: one step, distinct failure, never a test red.
- Fault tests: `tools/registry/src/registry-route.fault.test.ts` (metadata outside the allowlist; bytes differing from the lock; outage/404 at start; a stalled registry past the budget → `LaneStartError`; natives neither consumer installs unfetched and refused precisely, wasm32/host-matching/cpu-less fetched; concurrent lane starts on one cold cache; lock outside the upstream; a residue answer cut mid-body logged as an outage, a client's own abort closing its upstream request and not logged; swallowed refusal named by test; native guard; `npm ci` through the route asks no metadata; live pass-through), `tools/registry/src/lane-server-timeout.contract.test.ts` (every lock-capable webServer timeout > the budget), `tests/integration/registry-lock-route.fault.test.ts` (rifty's client: lock → zero metadata; a lock no longer satisfying package.json → red naming the key).
- Nightly cost: 97.2 runner-min ≈ 1.6 runner-h/night, 14.6 min wall on 10 slots (dispatch 2026-12-06, run 47690560350; browser-unit 73.7, no-coi 20.1, e2e 2.4, isolate-host-edges 1.0).
- Vitest lanes: `vitest-lane-reporter.ts` (wired in `vitest.config.ts` and `run-vitest-shard.mjs`: CLI `--reporter` replaces config reporters) fails the run on any refusal, also one a test caught, naming the key and the test files whose run (import through afterAll) spans the event's `at`; an outage prints as in Playwright. Fault test: `tools/registry/src/vitest-lane-reporter.fault.test.ts` (real vitest both ways, real route).

## Lane conversions

Locks: `tests/registry-locks/<scenario>/` (package.json + npm 11.17 `--package-lock-only --ignore-scripts` lock; `--force` where npm refuses a wasm32 direct dependency on the host platform), seeded by `registryLock()` into the test's project in lock mode only; `tools/perf/child-fs/scenario-lock.json` is a gate lock in place, seeded in both modes: it is the bench workload's identity (scenario digest, native golden's module count), predating this ADR. Baked snapshots' locks are gate locks in place (`esbuild-vite-contract.spec.ts:1444` replays the vite8 snapshot's lock and fetches 2 of its tarballs).

- **no-coi** (lock, 2026-12): all 25 metadata-reading tests install from locks. Product fix carried with it: no-COI toolchain installs fetched tarballs straight from the upstream host (`no-coi-toolchain-install.ts`), bypassing the route and the lane-start check; now through `registryUrl` as the COI install (contract test RED first). `no-coi-pi-agent` keeps the React template's ranges in its package.json: its lock pins their 2026-12-06 resolution; fresh resolution is nightly's. `no-coi-pdf-text`: the native oracle ran `npm install <spec> --prefer-online`, now `npm ci` on the same lock through the lane's `--registry`; rifty's side ran `npm install <spec>`, now a bare `npm install` (the install command is not its subject; PDF text parity is).
- **browser-unit** (lock, 2026-12): 12 tests install from locks; the 5 browser-unit tests under §What leaves are tagged `@registry-nightly`.
- **Node / vitest** (lock, 2026-12): an egress trace over the 1043 gate files found 1 test reading the live registry: `packed-consumer.test.ts` (native `npm install <packed .tgz>` asked the packed package's deps' packuments). Lock mode: `npm ci` of `isolate-host-consumer` (the package's own registry deps) through the route, then the README's install line with `--registry`: 0 packuments, 0 refusals; isolated-vm's install script loads its shipped prebuild (no download). Every other npm/pnpm-spawning Node test already used a loopback registry or `--offline`.
