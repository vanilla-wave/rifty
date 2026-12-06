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
- **Lane start** (lock mode, before the server listens): every `package-lock.json` under `LANE_LOCK_ROOTS` (`tools/registry/src/registry-mode.ts`) is a gate lock. Each registry entry's tarball is fetched once into `node_modules/.cache/rifty-registry/tarballs` (never committed) and checked against the lock's `integrity` (sha512/sha1). Fails as itself, before any test: `registry unavailable at lane start` (transport/5xx/429 after 3 tries, backed off), `registry tarball no longer published (404 …)` (not retried), `tarball bytes differ from the lock` (not retried), an entry resolved outside the upstream (would leave the route), one tarball with two integrities. A corrupt cached file is refetched.
- **Lane reporter** (`lane-reporter.ts`, in every Playwright config next to CI's `PW_TEST_REPORTER`, which is additive): attributes each refusal to the tests running when it was logged and fails the run on any refusal, also one a test caught and survived. An upstream failure of the allowlisted residue is printed as a registry outage, never fails the run by itself.
- **Native package managers** (class guard, from #538): a lock lane gives children `npm_config_registry` / `pnpm_config_registry` = `http://127.0.0.1:9/rifty-lock-lane--pass-the-lane-registry-explicitly/` with 100 ms retries; inherited spellings of any case are dropped. A spawn without `--registry` fails at once naming the fix. Known limits (it catches an omitted registry, not an explicit one): `@scope:registry` in a user `.npmrc` (none on CI); an explicit `--registry <upstream>` or a child-specific `npm_config_registry` reaches live unrefused (a literal upstream is already a D-004 violation).
- **No lockfile in a product template** (§Fidelity, never a starter pin). A preset test supplies the lock; the cold install as the user gets it is nightly's.
- **No scheduled lock regeneration.** A lock changes only in a PR that needs it.

### Presets

A from-scratch preset runs `npm install && <dev>` the moment it opens, and its first install clears a foreign lock, so a test cannot lay one down. The lock is therefore an input of the first install, not part of the project:

- Workbench: `PlaygroundFirstMaterialization` `{kind:'install', lockfile?}` (lockfileVersion 3: the only one rifty replays) — written to `<root>/package-lock.json` before the first install, which replays it on the ordinary lock path (same boot line, no second install path). Not in identity, never in `plan.files`, so a reopen without it matches. Root sections must equal the plan's package.json (else loud `TypeError`: npm would silently re-resolve); supplied to an already-installed project → loud error.
- Playground: `?preset=<id>&lock=<same-origin path>` (`apps/playground/src/glue/preset-deep-link.ts`). A refused path, a redirect (could leave the origin), failed fetch, non-JSON body, rejected lock, or instant preset is a visible error naming `lock=` and the URL where it has one, and opens nothing — never a cold install instead. After open `preset`/`autorun`/`lock` leave the URL: the lock feeds the first install only, and a reload with `lock=` still in the URL hits the "already installed" refusal (the hosted webpack reload went red that way). Without `lock=` nothing changes. On the deploy `lock=` gets `index.html` (SPA fallback) → "lock=<path> (<url>) is not an npm package-lock: not JSON".
- Fixture locks: `tests/e2e/fixtures/preset-locks/<preset>/package-lock.json`, written by rifty's own client (`pnpm --filter @riftydev/playground preset-locks:write <preset>`) from the plan's package.json — the tree the product resolves cold, so replay keeps their bytes. `apps/playground/src/adapters/preset-locks.contract.test.ts` reds when a template's ranges change without regenerating, naming the command. Served by `/__e2e-fixtures` (dev and `vite preview`; not in `dist`).
- What the gate's lock lanes stop proving for these five presets: their cold install as the user gets it — proven wherever the lane is live (default e2e until its flip, nightly), opened by deep link without `lock=`. The launcher click stays covered by specs that still click (instant presets; `generic-dev-server-lifecycle` for hono-api). A context retains the plan without the lock, so restores and rollbacks after a catalog mutation reopen without it.
- prod + hosted lanes → `lock`: express-sqlite (fullstack-demo), hono-api, koa-api, webpack-dev-server, npm-dev-server-node-ws open via `openPresetForLane` — `lock=` in a lock lane, no `lock=` in a live lane (default e2e until its flip, nightly), so the cold install stays proven wherever the lane is live; no test leaves the gate.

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

Lane by lane, as each lane's tests are converted (sequence below); the nightly workflow runs the same lanes live and without test-supplied locks.

- By test: `npm-override-bare-version.spec.ts:66`, `owner-shell-cowsay.spec.ts:35`, `owner-snapshot-restore-exec.spec.ts:79` (resolution is their subject).
- By behaviour: fresh resolution of ranges and dist-tags against live packuments; presets' cold install as the user gets it (25 preset tests run in the gate on a test-supplied lock); native oracles' resolution of a named install. Unit/integration resolution tests on synthesized packuments stay in the gate.
- Each conversion PR lists here what it moved; a test whose subject a lock would change is listed, not converted.

### Sequence

1. This PR: route, modes, guard, reporter, fault tests, ADR. Every lane names `live` — nothing is red-on-metadata before its tests are converted.
2. One PR per lane — browser-unit, no-coi, prod + hosted with the preset-lock mechanism, e2e, Node (native-npm oracles) — each converts its tests, adds their locks under `LANE_LOCK_ROOTS` and flips its lane to `lock`.
3. Nightly workflow before the PR that removes the three resolution tests from the gate.

## Consequences

- Registry drift cannot red a PR whose lanes are in lock mode; it shows in the nightly run (compat ⚠️ + backlog when real).
- A gate lane proves trees its locks pin; whether the product resolves the same tree today is nightly's question, not the gate's.
- A new test that installs without a lock, or a dependency added without updating a lock, is red on its PR naming the key and the test.
- Lane start reads the registry for immutable tarballs only: one step, distinct failure, never a test red.
- Fault tests: `tools/registry/src/registry-route.fault.test.ts` (metadata outside the allowlist; bytes differing from the lock; outage/404 at start; concurrent lane starts on one cold cache; lock outside the upstream; a residue answer cut mid-body logged as an outage, a client's own abort closing its upstream request and not logged; swallowed refusal named by test; native guard; `npm ci` through the route asks no metadata; live pass-through), `tests/integration/registry-lock-route.fault.test.ts` (rifty's client: lock → zero metadata; a lock no longer satisfying package.json → red naming the key).
- Open: nightly cost (runner-h/night, counts in I1) — measured by the nightly PR.
- Open: the lane reporter is Playwright-only. In a vitest lock lane (the Node-lane PR) a refusal reds only through the failing package-manager command; one a test expects or swallows passes — that PR decides the attribution.
