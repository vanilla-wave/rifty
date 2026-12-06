# ADR 0584: Gate replays recorded npm-registry responses

Status: Proposed
Date: 2026-12

> TL;DR: gate lanes read `/npm-registry` from a committed manifest of real, content-addressed registry answers; mutable answers live in one fixed release of this repo, version tarballs come from the registry by recorded hash; a miss is a loud red; the live registry is the canary's job.

## Context

Live registry drift was the one red no code change causes: after the draft gate 14 heavy attempts / 37 runner-h (4.1%), main red 6.6 h (C2: transitive `@babel/runtime` moved a pinned module count). Both dev proxies (`vite.config.ts`, `vite.no-coi.config.ts`; ADR-0005) passed through uncached, and three Node-side tests ran real `npm` at the live registry (no-coi `no-coi-pdf-text`, isolate-host `packed-consumer`, the e2e `http-close-command-drain` native oracle). The registry is an external boundary (AGENTS.md §Fidelity): recording its real answers is allowed, inventing them is not.

Mechanism sweep (fault-classes §Class-kill): existing registry stand-ins are `tests/integration/fixtures/local-registry.ts` (synthesized packuments, unit fixture), `tests/no-coi/fixtures/npm-install-registry.ts` and the packed-consumer registry (local packages, own scenarios), node-parity-runner `fixtures/npm` and dep-snapshot tarball caches (lock-pinned bytes). None records what a lane read from the real registry; this is the first record/replay at the `/npm-registry` boundary, one chokepoint (`tools/registry/src/registry-handler.ts`) for every lane.

## Decision

- **One switch** `RIFTY_REGISTRY=replay|record|live`. Playwright configs and `tools/perf/bench.mjs` default to `replay`; unset off CI = `live` (a human's `pnpm dev`); unset on CI = the server refuses to start. No live fallback in replay.
- **Route**: a Vite plugin (dev + preview) serves `/npm-registry`; Node tests running real `npm` use the same handler as a local registry (`registry-server.ts`).
- **Key** = method + path/query up to URI equivalence (percent-escape case: npm sends `%2f`, npm-client `%2F`) + accept class (full vs `application/vnd.npm.install-v1+json`). **Entry** = status, `content-type` + `cache-control`, sha256, size, `recordedAt`, tarball `integrity`, bundle. Bodies are stored decoded; fetch clients observe the same bytes. Not kept: etag/last-modified (clients never send conditionals), cookies, every request header (the recorder forwards only `accept`).
- **Record**: 2xx/4xx kept; 429/5xx shown to the client (with its `Retry-After`), never kept; 3xx refused (its `Location` would lead replay to live); non-GET/HEAD refused in every mode; a tarball is kept only if its sha512 (or legacy sha1) equals its packument's `dist.integrity`. Blob written atomically before its journal line; `mergeJournal` drops torn lines and entries whose blob is absent; record/refresh/pack read–modify–write the manifest under one lock file (`manifest.json.lock`), so concurrent commands each land. A snapshot records from one upstream (`.npmrc` `registry=` or `RIFTY_REGISTRY_UPSTREAM`, D-004); a different one is refused.
- **Replay**: every blob is re-hashed on read; a miss, a missing blob or a hash mismatch answers 410 + `x-rifty-registry: miss` (never 404: a test expecting a real 404 must not pass on a miss) and appends to a miss log, as does any other refusal (non-read 405, handler 502); the Playwright global teardown fails the run on any miss, also one a test swallowed; `startRegistryServer().misses()` does the same for Node tests.
- **Native package managers** (class guard; three oracles had bypassed replay): every replay/record lane process (`registryLaneEnv`: Playwright configs, bench, `vitest.workspace.ts` for every vitest project) gives children `npm_config_registry` / `pnpm_config_registry` (npm/npx vs pnpm 11+; no gate test spawns yarn) = `http://127.0.0.1:9/rifty-replay-lane--pass-the-lane-replay-registry-explicitly/`, 100 ms retries, npm update check off; inherited spellings of any case are dropped. A spawn without an explicit registry fails in < 1 s naming the fix; `--registry` or a per-spawn env value still wins. Not covered: `@scope:registry` in a user `.npmrc` (none on CI).
- **Product route**: every browser install fetches packuments and tarballs through the configured `/npm-registry` (`createProxiedRegistryClient`; packuments name upstream tarball URLs), so replay sees every registry byte a lane reads.
- **Static check**: `pnpm check:registry-snapshot` (`pr-check` static stage, which CI `lint-and-typecheck` runs) is a function of the tree only — red when a mutable entry is not in a store bundle, a tarball lacks `integrity` or sits in the store, an entry is not content-addressed, or carries a field/header outside the publishable set. Tracked bytes stay under `check:internal-hosts` (ADR-0583).
- **Freshness is not gated.** A rule that reds every PR on a date, fixed only by a publish, is a non-PR red by construction. Age and drift belong to the scheduled live canary (next PR): it compares live with the snapshot, opens the refresh PR, and is what goes red / opens an issue past N days. Until it lands **nothing guards age**; the snapshot date (oldest mutable `recordedAt`) is printed by `registry:fetch` and `check:registry-snapshot`.

### Store

- `tools/registry/snapshot/manifest.json` (committed) names each blob by sha256. **Mutable answers** are bundled as `<sha256>.tar.gz` assets of **one fixed release** of this repo (`registry-snapshot-store`, a prerelease, never `latest`); the manifest names each entry's bundle by hash and the release's download base as `store`. A new record adds an asset, never a release or tag, so watchers are not notified per refresh; unreferenced assets are deletable.
- **Version tarballs never enter the store**: npm refuses republish, so the registry is their immutable store. The manifest's recorded path, sha256 and the packument's `integrity` pin them. Also keeps third-party package contents (one in the gate carries an ADR-0583 label) out of this repo's releases, and the store at ~1/3 the size.
- **Lane start** (`pnpm registry:fetch` via `.github/actions/registry-snapshot`, in every job/shard that reaches the registry, before its first test; a replay server runs the same check at start): fetch the bundles and tarballs a fresh cache lacks, check each bundle against its name and each blob against its sha256 (+ tarball `integrity`), into `node_modules/.cache/rifty-registry/blobs`. It fails as itself: `registry unavailable at lane start` (transport/5xx/429, 3 tries backed off by `Retry-After` or exponentially, each attempt under a body-inclusive deadline), `registry tarball no longer published` (404/410, not retried), `tarball bytes differ from the record` (never retried), `bundle missing from the store`. An `actions/cache` keyed by the manifest hash (exact key only: one snapshot per cache, never a growing union; a refresh = one cold fetch) only accelerates: a hit is re-verified and touches neither store nor registry; eviction = the fetch; a corrupt cached blob is refetched and replaced.
- An asset changed or deleted under its hash name is a loud throw at lane start, never different bytes; a fixed release's mutability therefore costs no immutability. Do not enable GitHub immutable releases on it (assets are added over time).
- Nothing lists releases or reads `releases/latest`: `release.yml` triggers on `v*` tags only, no workflow listens to `release` events; the `rifty-release` skill compares against the previous `vX.Y.Z` release.
- **Publication** (`registry:pack`, every record and refresh): what would be uploaded is only mutable response bodies + kept headers; every new blob is scanned for ADR-0583's internal-host labels before bundling (fault tests, not convention). Upload (`registry:upload` → `gh release upload`) publishes: confirm first.
- A refreshed packument that trips the label scan: `registry:pack` refuses, naming the key; that refresh cannot ship, the snapshot keeps the package's previous answer, and the canary reports it stale — the choice (scenario change, or a declared ceiling) goes to the user. Never an exception list.
- **Unpublished or taken-down version** (npm security takedowns replace it with a placeholder): every lane fails at lane start with `registry tarball no longer published (404 …): <key>` — no test runs, so it never reads as a test red. Fix: re-record the lanes that read it (a new resolution), via the refresh PR. The canary sees it first.

### Refresh

`pnpm registry:refresh` re-asks the registry every mutable key through the same recorder (no lane run), then `registry:pack`, `registry:upload`, PR through the full gate. Honest replay: each answer is a real observation at its own `recordedAt`; unchanged bytes keep their bundle. A refreshed packument can move a lock-less resolution to a version whose tarball was never recorded: a miss on the refresh PR's gate, fixed by `registry:record -- <that spec>` — never served from live. Re-asking only packuments whose `time.modified` moved would be equivalent (unchanged bytes are a no-op) and saves only the download of unchanged ones; one path is enough.

Owner: the live canary workflow (next PR) runs refresh on a schedule and opens the PR; until it lands, the author of this ADR refreshes by hand. No gate goes red on age.

## Measurements (2026-12-06, local record of every registry-reading lane)

| | entries | raw | packed |
|---|---|---|---|
| mutable (packuments, 404) | 627 | 419 MB | 68 MB bundle |
| version tarballs | 751 | 145 MB | not stored |

- Full packuments dominate (`@types/node` 11 MB, `webpack` 5 MB, `electron-to-chromium` 5 MB); npm-client asks for them, so replay serves them unabridged. 70 of the first 303 packuments (119 MB) had changed within 7 days: in git that is ~35 MB of history per weekly refresh, so no blob is committed.
- Refresh: 627 mutable answers re-asked in 19 s (~420 MB download, one machine); 0 changed over ~4 h. Lane start, cold cache: 10 s (bundle + 751 tarballs); warm: 1.2 s (hash check only).
- Full re-record of every lane: ~2.5 h wall locally with 5 lanes in parallel ≈ the heavy gate's runner time; needed only for misses a refresh exposes, per spec.

## Consequences

- Registry drift can no longer turn a PR red; it reaches the gate only through a refresh PR, where it is attributable.
- Gate scenarios run against the snapshot's versions: "similar but different" is held by the canary (drift → backlog + compat ⚠️), not by the gate; until the canary lands, by nothing.
- A new registry request is red on the PR that adds it, with the record command; recording needs live network, uploading needs `gh` rights on this repo.
- Lane start still reads the registry for tarballs on a cache miss: immutable bytes, one step, distinct failure — not a test red.
- Proof that clients cannot tell: `tests/integration/registry-replay-identity.opt-in.test.ts` (npm-client direct = record = replay, byte-identical trees and lockfile); real `npm` (11, full packuments: the same keys npm-client asks) through replay in isolate-host `packed-consumer`, no-coi `no-coi-pdf-text` and the e2e `http-close-command-drain` oracle.
