# ADR 0583: Internal hosts never enter committed bytes; recorded evidence is redacted, not rewritten

Status: Accepted
Date: 2026-12

> TL;DR: the public repo carries no internal host in any tracked byte (`.gz` decompressed). Bench
> corpus seeds pin the npmjs origin; the native bench lanes install from it whatever the
> developer's `~/.npmrc`; recorded archives that named an internal mirror are redacted to a
> visible `.test` placeholder, hashes re-recorded with the previous ones kept. Guards:
> `check:lockfile-registry` with no exemptions, `check:internal-hosts` over every tracked byte.

## Context

An internal npm mirror's host reached `main` (sweep 2026-12-03): 14 bench corpus seeds (lock
`resolved`), 5 recorded-run archives (locks inside), 3 producer reports (terminal output), 2 prose
lines. `check:lockfile-registry` passed only through 19 sha256 exemptions; nothing looked at
prose or terminal text. Source, measured: the native lanes install in a temp workspace outside the
checkout, so the repo `.npmrc` (npmjs, PR #81) does not apply; a mirror `~/.npmrc` serves the
install, and any package the agent adds gets the mirror in `resolved`, which the run records.
npm's default `replace-registry-host=npmjs` keeps a mirror-pinned seed on the mirror even when the
registry is npmjs. The user decided 2026-12-03 to fix it now (backlog
`agent-bench-corpus-mirror-lockfiles`), overturning «wait for the next corpus version».

## Decision

1. **Seeds**: every `resolved` = canonical npmjs URL (`/<name>/-/<base>-<version>.tgz`, no mirror
   query); `integrity` untouched. Proof 2026-12-03: 1060/1060 distinct tarballs 200 from npmjs
   with matching integrity; `npm ci --cache <empty> --registry=https://registry.npmjs.org/` green
   for all 14 seeds, every fetch on npmjs. Manifests carry new `inputsSha256`/`lockSha256`.
2. **Native lanes** (`lanes/local-reference.ts` `nativeLaneEnv`): `npm_config_registry` = npmjs
   for the lane's install, the agent and its children. Probe (csv-workflow-v5, mirror user
   config): before — tarballs from the mirror for either seed form, an added package's `resolved`
   on the mirror; after — tarballs and added `resolved` on npmjs. Tarball bytes are the same
   (integrity); scoring unchanged.
3. **Recorded evidence is redacted, not rewritten**: the host becomes `redacted-mirror.test`
   (RFC 6761, never resolves, visibly not a registry); one other internal name becomes
   `redacted-internal-name`; nothing else changes. Replacing it with the public registry would
   falsify what the run fetched. Manifests (`source-artifacts` bundles) keep the recorded size and
   hash as `redactedFrom` and a top-level `redaction` record. Corrects ADR-0532 §1 «immutable».
4. **Guards**: `check:lockfile-registry` loses its exemption list — a lock in tracked bytes passes
   only on its own addresses. `check:internal-hosts` scans every tracked byte for denied DNS
   labels listed as length + sha256, never plaintext; failures print path, line and digest
   prefix only (CI logs are public). Both in `pr:check` static and CI `lint-and-typecheck`
   (docs-only PRs too).

## Redacted archives (2026-12-03)

Previous sha256 → current; count = host occurrences replaced.

| Archive | Count | Recorded | Redacted |
|---|---:|---|---|
| `docs/backlog/distribution/reference/agent-bench-baseline-native.json.gz` | 326 | `0b122fe916df…4677` | `2e4cd60d7a63…2d20` |
| `docs/backlog/distribution/reference/agent-eval-csv-export-controls-data.json.gz` | 249 | `a55d74e69cf3…6636` | `e43ee830f223…be58` |
| `tools/agent-bench/reports/summaries/2026-09-13-gpt-5.6-sol/source-artifacts.json.gz` | 3138 | `501a2feccc14…8e8b` | `edd5e49fa6a4…47f5` |
| `tools/agent-bench/reports/summaries/2026-09-27-gpt-6-luna-baseline/source-artifacts.json.gz` | 3138 | `8e82df4ea1f1…8ebe` | `3c3ac91ca5e2…8bf3` |
| `tools/agent-bench/reports/summaries/2026-09-28-gpt-6-luna-rerun/source-artifacts.json.gz` | 3138 | `6fab272bd4ba…cd8a` | `eaa83fa0ef4c…0143` |
| `tools/agent-bench/reports/summaries/2026-10-15-eval-v18-corrected/report.json.gz` | 1 (+1 name) | `25e93c3bf982…f56f` | `93158ee8b9a6…7511` |
| `tools/agent-bench/reports/summaries/2026-11-23-pi-0.85.1-baseline/report.json.gz` | 2 | `6bd5226de440…74f0` | `0c68c10bfd9d…cd02` |
| `tools/agent-bench/reports/summaries/2026-11-23-pi-1.6.0-upgrade/report.json.gz` | 7 | `7bee57f2bc41…e99c` | `285b0eadae6e…e5bd` |

The three bundles' `manifest.json.gz` each re-record 30 entries (`redactedFrom`). Evidence docs
written before 2026-12-03 cite the recorded hashes.

## Consequences

- Reports recorded before 2026-12-03 cite the previous seed `lockSha256`; their plans differ from
  later runs', so `compare` refuses them as a baseline (`assertComparablePlans`) — a new baseline
  is a new run.
- On a machine whose user config points at a mirror, native lanes now fetch from npmjs: one more
  network dependency, the same bytes.
- Declared limits: git history and earlier tags keep the host (no rewrite); published tarballs are
  outside a tree check (`docs/backlog/toolchain-build/packed-tarball-registry-host-guard.md`); a
  label glued to other label chars, escaped, or inside nested compression is not read;
  scoped-registry lines in `~/.npmrc` (`@scope:registry=`) still apply to native lanes.
- Mirror query parameters stay in the redacted archives' URLs (no host, recorded bytes).
