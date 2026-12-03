# ADR 0583: Internal hosts never enter committed bytes; recorded evidence is redacted, not rewritten

Status: Accepted
Date: 2026-12

> TL;DR: the public repo carries no internal host in any tracked byte (`.gz` decompressed). Bench
> corpus seeds pin the npmjs origin; the native bench lanes install from it whatever registry the
> developer's config or env names (scoped registries excepted); recorded archives that named an
> internal mirror are redacted to a visible `.test` placeholder, its URL query dropped, and
> developer-machine listings in them replaced by markers; hashes re-recorded with the previous
> ones kept. Guards: `check:lockfile-registry` with no exemptions and no host in its output,
> `check:internal-hosts` over every tracked byte.

## Context

An internal npm mirror's host reached `main` (sweep 2026-12-03): 14 bench corpus seeds (lock
`resolved`), 5 recorded-run archives (locks inside), 3 producer reports (terminal output), 2 prose
lines. `check:lockfile-registry` passed only through 19 sha256 exemptions; nothing looked at
prose or terminal text. Source, measured: the native lanes install in a temp workspace outside the
checkout, so the repo `.npmrc` (npmjs, PR #81) does not apply; a mirror `~/.npmrc` serves the
install, and any package the agent adds gets the mirror in `resolved`, which the run records.
npm's default `replace-registry-host=npmjs` keeps a mirror-pinned seed on the mirror even when the
registry is npmjs. The user decided 2026-12-03 to fix it now (relayed by the manager; the backlog item that
tracked it is deleted, delivered here), overturning their 2026-11-29 «wait for the next corpus
version».

## Decision

1. **Seeds**: every `resolved` = canonical npmjs URL (`/<name>/-/<base>-<version>.tgz`, no mirror
   query); `integrity` untouched. Proof 2026-12-03: 1060/1060 distinct tarballs 200 from npmjs
   with matching integrity; `npm ci --cache <empty> --registry=https://registry.npmjs.org/` green
   for all 14 seeds, every fetch on npmjs. Manifests carry new `inputsSha256`/`lockSha256`.
2. **Native lanes** (`lanes/local-reference.ts` `nativeLaneEnv`): `npm_config_registry` = npmjs
   for the lane's install, the agent and its children; every other spelling of that key goes
   first (npm reads `npm_config_*` case-insensitively, the last in env order wins). Probe (csv-workflow-v5, mirror user
   config): before — tarballs from the mirror for either seed form, an added package's `resolved`
   on the mirror; after — tarballs and added `resolved` on npmjs. Tarball bytes are the same
   (integrity); scoring unchanged.
3. **Recorded evidence is redacted, not rewritten**: the host becomes `redacted-mirror.test`
   (RFC 6761, never resolves, visibly not a registry) and the mirror's URL query (a key naming the
   vendor, values pointing at blobs in an internal store) is dropped. Content that is not bench
   output and describes the developer machine is replaced by a one-line marker naming the line
   count and the reason: a directory listing of temp files and installed applications (528 lines)
   and a process list (10 lines). Nothing else changes. Replacing the host with the public
   registry would falsify what the run fetched. Home-directory paths stay (public login). Manifests (`source-artifacts` bundles) keep the recorded size and
   hash as `redactedFrom` and a top-level `redaction` record. Corrects ADR-0532 §1 «immutable».
4. **Guards**: `check:lockfile-registry` loses its exemption list — a lock in tracked bytes passes
   only on its own addresses — and its refusals print carrier, first location and a sha256
   prefix of the refused origin/host/value — no bytes of the scanned content: no value, key,
   embedded-carrier name or parser quote; positions are lines in the decoded file (a binary
   search finds a JSON syntax error's line) or ordinals.
   `check:internal-hosts` scans every tracked byte for denied tokens (the domain label, the
   mirror's query key) listed as length + sha256, never plaintext; failures print path, line and
   digest prefix only. CI logs are public. Both in `pr:check` static and CI `lint-and-typecheck`
   (docs-only PRs too).

## Redacted archives (2026-12-03)

Recorded sha256 → current; what was replaced (× = occurrences).

| Archive | Replaced | Recorded | Redacted |
|---|---|---|---|
| `docs/backlog/distribution/reference/agent-bench-baseline-native.json.gz` | host ×326, query ×260 | `0b122fe916df…4677` | `c81ad5778a83…f920` |
| `docs/backlog/distribution/reference/agent-eval-csv-export-controls-data.json.gz` | host ×249, query ×159 | `a55d74e69cf3…6636` | `a7a7b5868875…e570` |
| `tools/agent-bench/reports/summaries/2026-09-13-gpt-5.6-sol/source-artifacts.json.gz` | host ×3138, query ×2346, process list ×9 | `501a2feccc14…8e8b` | `ae290329380a…49e9` |
| `tools/agent-bench/reports/summaries/2026-09-13-gpt-5.6-sol/report.json.gz` | process list ×1 | `af366e508b9a…57e4` | `5f761bd586bb…5bc1` |
| `tools/agent-bench/reports/summaries/2026-09-13-gpt-5.6-sol/original-report.json.gz` | process list ×1 | `b263554b61ed…12de` | `10084200948d…2c4b` |
| `tools/agent-bench/reports/summaries/2026-09-27-gpt-6-luna-baseline/source-artifacts.json.gz` | host ×3138, query ×2148 | `8e82df4ea1f1…8ebe` | `a195e06f1775…c0d0` |
| `tools/agent-bench/reports/summaries/2026-09-28-gpt-6-luna-rerun/source-artifacts.json.gz` | host ×3138, query ×2148 | `6fab272bd4ba…cd8a` | `705c96b94483…60c8` |
| `tools/agent-bench/reports/summaries/2026-10-15-eval-v18-corrected/report.json.gz` | host ×1, query ×1, listing (528 lines) | `25e93c3bf982…f56f` | `797b70419e27…93f4` |
| `tools/agent-bench/reports/summaries/2026-11-23-pi-0.85.1-baseline/report.json.gz` | host ×2, query ×2 | `6bd5226de440…74f0` | `bc8fb7ddfb59…9c82` |
| `tools/agent-bench/reports/summaries/2026-11-23-pi-1.6.0-upgrade/report.json.gz` | host ×7, query ×7 | `7bee57f2bc41…e99c` | `2e995dc78493…4381` |

The three bundles' `manifest.json.gz` keep the recorded size/hash of each changed record as
`redactedFrom` (30, 30, 31 records) plus a top-level `redaction` record. Evidence docs written
before 2026-12-03 cite the recorded hashes and point here.

## Consequences

- Reports recorded before 2026-12-03 cite the previous seed `lockSha256`; their plans differ from
  later runs', so `compare` refuses them as a baseline (`assertComparablePlans`) — a new baseline
  is a new run.
- On a machine whose user config points at a mirror, native lanes now fetch from npmjs: one more
  network dependency, the same bytes.
- Not measured: a native install of the old mirror-pinned seeds from outside the mirror's network
  (the probes ran inside it; they showed only that such a seed fetches from the mirror under any
  registry config). No full bench run followed the change; "scoring unchanged" rests on identical
  integrity.
- Declared limits: git history and earlier tags keep the host (no rewrite); published tarballs are
  outside a tree check (`docs/backlog/toolchain-build/packed-tarball-registry-host-guard.md`);
  `check:internal-hosts` reads a token after the JSON escapes `\n` `\r` `\t` `\b` `\f` or after a
  CSI `ESC[` + digits/`;` + letter (ESC raw or `\u001b`) as separate, but not one glued to other
  label chars, after textual `\x1b[` / `\033[` / `\e[`, a private CSI (`ESC[?25h`), a
  colon-parameter SGR (`ESC[38:5:2m`), a non-CSI escape (`ESC(B`) or `\u000a`, nor one escaped
  (`%2d`, `\u002d`), base64, UTF-16, in nested compression or gzip under another extension, in
  path names or symlink targets; scoped-registry settings (`@scope:registry`) still apply to native lanes.
- The `.test` placeholder passes `check:lockfile-registry` anywhere: the guard does not tell a
  redacted record from a seed, so a seed "redacted" instead of rewritten passes both guards and
  fails only at install (the corpus loader and a native run).
