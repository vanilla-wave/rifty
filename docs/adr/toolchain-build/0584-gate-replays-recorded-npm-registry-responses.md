# ADR 0584: Gate replays recorded npm-registry responses

Status: Proposed
Date: 2026-12

> TL;DR: gate lanes read `/npm-registry` from a committed manifest of real, content-addressed registry answers whose bytes live in one fixed release of this repo; a miss is a loud red; the live registry is the canary's job.

## Context

Live registry drift was the one red no code change causes: after the draft gate 14 heavy attempts / 37 runner-h (4.1%), main red 6.6 h (C2: transitive `@babel/runtime` moved a pinned module count). Both dev proxies (`vite.config.ts`, `vite.no-coi.config.ts`; ADR-0005) passed through uncached, and two Node-side tests ran real `npm` at the live registry (`no-coi-pdf-text`, isolate-host `packed-consumer`). The registry is an external boundary (AGENTS.md §Fidelity): recording its real answers is allowed, inventing them is not.

Mechanism sweep (fault-classes §Class-kill): existing registry stand-ins are `tests/integration/fixtures/local-registry.ts` (synthesized packuments, unit fixture), `tests/no-coi/fixtures/npm-install-registry.ts` and the packed-consumer registry (local packages, own scenarios), node-parity-runner `fixtures/npm` and dep-snapshot tarball caches (lock-pinned bytes). None records what a lane read from the real registry, so none can replace the proxy; this is the first record/replay at the `/npm-registry` boundary, one chokepoint for every lane.

## Decision

- **One switch** `RIFTY_REGISTRY=replay|record|live` (`tools/registry/src/registry-config.ts`). Playwright configs and `tools/perf/bench.mjs` default to `replay`; unset off CI = `live` (a human's `pnpm dev`); unset on CI = server refuses to start. No live fallback in replay.
- **Route**: a Vite plugin (dev + preview) serves `/npm-registry`; Node tests running real `npm` use the same handler as a local server (`registry-server.ts`).
- **Key** = method + exact path/query + accept class (full vs `application/vnd.npm.install-v1+json`). **Entry** = status, `content-type` + `cache-control`, sha256, size, `recordedAt`, tarball `integrity`, bundle. Bodies are stored decoded (no `content-encoding`); fetch clients observe the same bytes. Not kept: etag/last-modified (so clients never send conditionals), cookies, every request header (the recorder forwards only `accept`).
- **Record**: 2xx/4xx kept; 429/5xx shown to the client, never kept; 3xx refused (its `Location` would lead replay to live); non-GET/HEAD refused in every mode; a tarball is kept only if its sha512 (or legacy sha1) equals its packument's `dist.integrity`. Blob written atomically before its journal line; `mergeJournal` drops torn lines and entries whose blob is absent. A snapshot records from one upstream (`.npmrc` `registry=` or `RIFTY_REGISTRY_UPSTREAM`; D-004).
- **Replay**: every blob is re-hashed on read; a miss, a missing blob or a hash mismatch answers 410 + `x-rifty-registry: miss` (never 404: a test expecting a real 404 must not pass on a miss) and appends to a miss log; the Playwright global teardown fails the run on any miss, also one a test swallowed; `startRegistryServer().misses()` does the same for Node tests.
- **Freshness**: `pnpm check:registry-snapshot` (static, lint job) is red when the oldest mutable answer (packument, 4xx) is > 7 days old, an entry is not in a store bundle, or an entry carries a field/header outside the publishable set. Version tarballs do not age: npm refuses republish and the integrity pins them.

### Store

Measured (local record of every registry-reading lane): see §Measurements. Full packuments dominate (`@types/node` 11 MB, `webpack` 5 MB, `electron-to-chromium` 5 MB); npm-client asks for them, so replay serves them unabridged. 70 of the first 303 packuments (119 MB) changed within 7 days: git would grow ~35 MB per weekly refresh, forever. So blobs are not in git:

- `tools/registry/snapshot/manifest.json` (committed) names each entry's blob by sha256 and its bundle by sha256, plus `store` = the download base of **one fixed release** of this repo (`registry-snapshot-store`, a prerelease, never `latest`). Assets are `<sha256>.tar.gz`; a new record adds an asset, no new release or tag, so watchers are not notified per refresh. Unreferenced assets are deletable.
- A replay server first runs `ensureBlobs`: fetches the bundles holding missing blobs, checks each bundle against its name and each blob against its address, into `node_modules/.cache/rifty-registry/blobs`. A CI cache of that directory may only accelerate it.
- Mutability of a fixed release does not weaken this: an asset changed or deleted under its hash name is a loud throw at server start, never different bytes served. Do not enable GitHub immutable releases on it (assets are added over time).
- Nothing lists releases or reads `releases/latest`: `release.yml` triggers on `v*` tags only, no workflow listens to `release` events; the `rifty-release` skill now compares against the previous `vX.Y.Z` release.
- **Publication** (`registry:pack`): only response bodies and the kept headers; ADR-0583's internal-host labels are scanned in every new blob (tarballs decompressed) before bundling. Covered by tests, not convention.
- Upload (`registry:upload` → `gh release upload`) publishes: confirm first.

### Refresh

`pnpm registry:refresh` re-asks the registry every mutable key through the same recorder (no lane run), `registry:pack`, `registry:upload`, PR. Honest replay: each answer is a real observation at its own `recordedAt`; unchanged bytes keep their bundle. A refreshed packument can move a lock-less resolution to a version whose tarball was never recorded: that is a miss on the refresh PR's gate, fixed by `registry:record -- <that lane/spec>` — never served from live. Re-recording only packuments whose `time.modified` moved is equivalent (unchanged bytes are a no-op) but saves only the download of unchanged packuments; not worth a second path.

Owner: the live canary workflow (next PR) runs refresh on a schedule and opens the PR; until it lands, the author of this ADR refreshes by hand. Without a refresh the gate is red on day 8.

## Measurements

<filled from the record run>

## Consequences

- Registry drift can no longer turn a PR red; drift reaches the gate only through a refresh PR, where it is attributable.
- Gate scenarios run against the snapshot's versions: "similar but different" is held by the 7-day gate plus the canary (drift → backlog + compat ⚠️), not by the gate itself.
- A new registry request is a red on the PR that adds it, with the record command; recording needs live network and `gh` publish rights for the upload.
- Opt-in proof: `tests/integration/registry-replay-identity.opt-in.test.ts` (npm-client direct = record = replay, byte-identical trees and lockfile); real npm through replay in isolate-host `packed-consumer`.
