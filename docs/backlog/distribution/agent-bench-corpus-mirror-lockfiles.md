---
area: distribution
status: draft
title: Frozen bench corpus seeds and evidence archives pin locks on an internal mirror
created: 2026-11-25
why: 19 frozen files embed package-locks whose `resolved` sits on an internal npm mirror — host leaked, replay outside that network unverified. Answered 2026-12-03 (fix now); done in the PR of branch t3/bench-corpus-public-registry, delete after its review.
sources: [PR #465, tools/checks/lockfile-registry.mjs]
code: [tools/checks/lockfile-registry.mjs, tools/checks/internal-hosts.mjs, tools/agent-bench/src/lanes/local-reference.ts, tools/agent-bench/corpus/core-v1.json, tools/agent-bench/corpus/boundary-v1.json]
---

## Context

Finding. `pnpm check:lockfile-registry` (PR #465) scans locks embedded in
`.json`/`.json.gz` and finds 19 frozen files with `resolved` on an internal
mirror (no other violator in the tree). They sit in its `EXEMPT` list (path +
sha256 of the bytes; changed/deleted bytes fail the row).

- Corpus seeds (14): `tools/agent-bench/corpus/cases/*/project.json`, key
  `package-lock.json`. Bytes pinned by `inputsSha256`/`lockSha256` in
  `tools/agent-bench/corpus/core-v1.json` (6 cases; its `purpose`: "same
  inputs/locks … as eval-v18") and `boundary-v1.json` (8). Reports citing the
  `lockSha256` values:
  `tools/agent-bench/reports/summaries/2026-10-15-eval-v18-corrected`,
  `2026-11-23-pi-0.85.1-baseline`, `2026-11-23-pi-1.6.0-upgrade`.
- Evidence archives (5), recorded runs — never rewritten, exempt until deleted:
  `docs/backlog/distribution/reference/agent-bench-baseline-native.json.gz`
  (`finalDiff` before/after), `docs/backlog/distribution/reference/agent-eval-csv-export-controls-data.json.gz`,
  `tools/agent-bench/reports/summaries/{2026-09-13-gpt-5.6-sol,2026-09-27-gpt-6-luna-baseline,2026-09-28-gpt-6-luna-rerun}/source-artifacts.json.gz`.

Outside the guard (prose, not locks), the same host in committed bytes
(sweep 2026-11-26: `git grep` + every tracked `.json.gz`):
`tools/agent-bench/reports/summaries/{2026-10-15-eval-v18-corrected,2026-11-23-pi-0.85.1-baseline,2026-11-23-pi-1.6.0-upgrade}/report.json.gz`
(`resolved` lines in `/runs/N/terminalTail`), `CHANGELOG.md:582`,
`docs/backlog/distribution/reference/ai-agent-mode-refine-evidence.md:44`.

Functional impact: not measured. Native lanes write the seed and run a bare
`npm install --no-audit --no-fund` (`tools/agent-bench/src/lanes/local-reference.ts:35`,
no `--registry`: the user's `.npmrc` applies); rifty lanes type `npm install`
in the rifty terminal (`lanes/rifty.ts:82`; no-COI lane: `registryUrl:
'/npm-registry'`, `no-coi-page.ts:39,55`). Whether a native install outside the
mirror's network fails on the lock's `resolved` host is unverified. Known harm:
mirror host in committed bytes.

## Question

Scope of the answer: every place above that names the host in committed bytes
(19 exempt files, 3 report archives, 2 prose lines) — not only the locks.
Rewrite the 14 seed hosts to `https://registry.npmjs.org` now (new
`inputsSha256`/`lockSha256` in both manifests, prior reports' byte identity
becomes historical), or wait for the next corpus version
(`docs/backlog/distribution/agent-bench-contract-first-corpus.md`) and drop the
rows then? Owner: user.

Answered in part 2026-11-29 — the user (relayed by the manager), «ок, продолжай» to the manager's
list introduced with «Открыты три небольших вопроса; «ок» означает мою рекомендацию по всем трём.»;
the second: «Корпус бенча с адресами внутреннего зеркала (19 lock-файлов в исключениях проверки).
Варианты: переписать адреса сейчас или дождаться следующей версии корпуса. Рекомендую ждать: файлы
только для замеров, в поставку не идут.» The manager's reading: the 14 corpus seeds wait for the
next corpus version (`docs/backlog/distribution/agent-bench-contract-first-corpus.md`) and their
`EXEMPT` rows stay until then; the 5 evidence archives keep their own rule above (exempt until
deleted). Not put before the user, still open with them: the 3 report archives and the 2 prose
lines that name the host.

Whoever rewrites must measure, not assume:

- `integrity` unchanged; `npm ci --cache <empty> --registry=https://registry.npmjs.org/`
  fetches every tarball and matches.
- Open fork (claim, no artifact yet): npm's `replace-registry-host` default
  (`npmjs`) rewrites only npmjs-host `resolved` URLs to the configured
  registry. If so, today a native install fetches the mirror URLs as written,
  and after a rewrite it follows the user's `.npmrc` registry — the native
  lanes' install source changes either way. Probe the native `npm install`
  with both lock forms, with and without a mirror `.npmrc`, before landing.
- Drop the matching `EXEMPT` rows in the same change (the guard refuses a stale row).

## Answer — 2026-12-03

The user, relayed by the manager on 2026-12-03: fix it now. This overturns the
2026-11-29 reading above («wait for the next corpus version»); the scope is every place above,
seeds, archives, report archives and prose. The manager's defaults (reversible): seeds rewritten,
recorded archives redacted (not rewritten to the public registry), prose reworded, guard without
exemptions, the wider class (host in any committed byte) checked.

Done (PR of branch `t3/bench-corpus-public-registry`, decision ADR-0583):

- Seeds: canonical npmjs `resolved` (the mirror's URLs also carried an encoded scope and a
  mirror-only query: not a host swap but the URL npm writes against npmjs), integrity untouched;
  new hashes in both manifests, their `purpose` says why. Measured: 1060/1060 distinct tarballs
  200 from npmjs with matching integrity; `npm ci --cache <empty> --registry=…npmjs…` green for
  all 14, every fetch on npmjs.
- Open fork closed, measured (csv-workflow-v5, `--userconfig` with a mirror registry vs npmjs):
  mirror-pinned seed → tarballs from the mirror under both configs (`replace-registry-host=npmjs`
  does not touch a non-npmjs host); npmjs seed → npmjs under npmjs config, the mirror under the
  mirror config, lock unchanged; a package added under the mirror config gets the mirror in
  `resolved` — the source of the recorded hosts. Native lanes now set `npm_config_registry`
  (`nativeLaneEnv`): npmjs seed + mirror config → npmjs fetches, added package on npmjs.
- 10 archives redacted (round 2 after review: mirror URL query dropped, a developer-machine
  directory listing and process list replaced by markers; table in ADR-0583, manifests keep
  `redactedFrom`); 2 prose lines reworded; `EXEMPT` removed; `check:internal-hosts` added
  (host label and query key as digests); `check:lockfile-registry` prints no refused host;
  `nativeLaneEnv` drops every spelling of the registry env key before pinning.
- Consequence: reports before 2026-12-03 cite the previous `lockSha256` and are no `compare`
  baseline for later runs.

