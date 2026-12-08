---
area: toolchain-build
status: draft
title: The lockfile-registry guard reads and decodes every tracked JSON file — can it keep its guarantee for a fraction of the cost?
created: 2026-12-07
why: one scan decodes 805 MB of tracked JSON (5.5 s, 1.55 GB RSS locally; 30 s in a merge_group static stage), paid by every push's static stage; 310 MB of it is one agent-bench artifact
epic: ci-throughput-5x
sources: [docs/backlog/toolchain-build/tests-within-2x-of-timeout.md, PR #631, PR #647, CI run 47783963750, CI run 47788526806, CI run 47792269269]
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
- Profile, 2026-12-07 (#647, 5.5 s): 2.07 s the embedded-lock walk (a JSON pointer built for
  every key of the parsed documents), 1.15 s gunzip + 0.6 s utf8 + 0.3 s concat, ≈ 1 s
  `JSON.parse`. Reading + gunzipping every tracked JSON alone: 1.5 s (805 MB decoded). Skipping
  the pointer unless a key/string can be a lock: 5.5 → 4.8 s (not shipped: a second code path
  for 13 %).
- The test rows that scanned the tree again (`lockfile-registry.test.ts:770`, `:776`'s green
  half; 11.3 s of 5 on 7763) were removed by #647 as a repeat of the static stage; only the
  stage pays the scan now.
- Per push: the local pre-push static stage and CI's static stage each run
  `check:lockfile-registry` (`tools/checks/pr-check.mjs`).
- Already a declared limit, not a tracked item: the guard's header (`size — each document is read
  and parsed whole (a 65 MB JSON costs memory/time…)`; the largest today is 310 MB) and trap
  `lockfile-mirror-host` (streaming of huge documents).

## Question

What must the scan read to keep its guarantee (tracked paths only, staged included; every lock
carrier, embedded locks in `.json` / `.json.gz` included; same answer locally and in CI) at a
fraction of today's time and memory? Part of it is not the scan's: 580 MB of the 805 MB are three
`tools/agent-bench/reports/summaries/*/source-artifacts.json.gz` (99–310 MB decoded each) —
whether those belong in git is the agent-bench owner's question, not the guard's.

Dedup: no match in `docs/backlog` (titles, `code:` of `lockfile-registry.mjs`:
`packed-tarball-registry-host-guard`, `check-entry-guard-silent-under-symlink` — other
defects), `docs/process/traps.md` (`lockfile-mirror-host` names the cost only as a declared
limit, no item), the epic maps or ADR §Declined concepts (grep `lockfile-registry`, `lock
carrier`, 2026-12-07).
