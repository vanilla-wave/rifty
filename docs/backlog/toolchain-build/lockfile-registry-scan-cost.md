---
area: toolchain-build
status: draft
title: The lockfile-registry guard reads and decodes every tracked JSON file — can it keep its guarantee for a fraction of the cost?
created: 2026-12-07
why: one scan costs 5.6 s and 1.55 GB RSS locally, paid by every push's static lane and by two test rows that run 11 s green past their 5 s timeout on EPYC 7763 (sync work: the timer cannot fire)
epic: ci-throughput-5x
sources: [docs/backlog/toolchain-build/tests-within-2x-of-timeout.md, PR #631, CI run 47783963750, CI run 47788526806, CI run 47792269269]
code: [tools/checks/lockfile-registry.mjs, tools/checks/lockfile-registry.test.ts]
---

## Context

Measured 2026-12-07, main 1f4e313a7:
- `node tools/checks/lockfile-registry.mjs`: 5.64 s wall, 1.55 GB max RSS (`/usr/bin/time`), 350
  lock carriers. Scope: tracked paths (`repoPaths`: `git ls-files --cached`), filtered in
  `checkLockfileRegistry` to lock basenames and every `.json` / `.json.gz` (an embedded lock can
  sit in any JSON): 755 files, 87 MB on disk, 73 gzipped. Every one is read and decoded (gunzip);
  only a document holding a lock marker (`MAYBE_EMBEDS`) is `JSON.parse`d whole — ≈ 105 of 755,
  ≈ 785 MB of decoded text. Largest decoded: three `tools/agent-bench/reports/summaries/*/
  source-artifacts.json.gz` (3–6 MB compressed → 99–310 MB of text, all parsed); the biggest
  compressed, `apps/playground/public/snapshots/*-node-modules.json.gz` (12–19 MB), decode to
  37–68 MB.
- `lockfile-registry.test.ts:770` (in-process scan) and `:776` (CLI via `spawnSync` + a red
  probe repo) under Vitest's 5 s default: 11.0–11.3 s and 9.5–9.9 s on EPYC 7763 (3 CI jobs after
  #631; 12.6, 13.3 s before), 8.1–8.5 s on 9V74. Green past the timeout: the scan is sync, so no
  timeout fires and the row has no working hang guard (the near-timeout list's "left" row).
- Per push: the local pre-push static stage and CI `lint-and-typecheck` each run
  `check:lockfile-registry` (`tools/checks/pr-check.mjs` static stage); the node lane's two rows
  scan again.
- Already a declared limit, not a tracked item: the guard's header (`size — each document is read
  and parsed whole (a 65 MB JSON costs memory/time…)`; the largest today is 310 MB) and trap
  `lockfile-mirror-host` (streaming of huge documents).

## Question

What must the scan read to keep its guarantee (tracked paths only, staged included; every lock
carrier, embedded locks in `.json` / `.json.gz` included; same answer locally and in CI) at a
fraction of today's time and memory? Once it does, the two rows leave the near-timeout list
without a raised bound.

Open: where the time sits (reading + gunzip of all 755, `JSON.parse` of the ≈ 105 marked
documents, the address walk) is not profiled; the 1.55 GB peak is consistent with whole-document
parses of the 99–310 MB agent-bench archives, unproven.

Dedup: no match in `docs/backlog` (titles, `code:` of `lockfile-registry.mjs`:
`packed-tarball-registry-host-guard`, `check-entry-guard-silent-under-symlink` — other
defects), `docs/process/traps.md` (`lockfile-mirror-host` names the cost only as a declared
limit, no item), the epic maps or ADR §Declined concepts (grep `lockfile-registry`, `lock
carrier`, 2026-12-07).
