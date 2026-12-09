---
area: perf
status: draft
title: OPFS drain nightly rows state the figures five nightly runs measured
created: 2026-12-08
why: the nightly-only rows of opfs-parallel-drain.spec.ts carry `physical: observed` figures from local runs and the 11 merge-queue candidates of #650, not from the nightly lane they now run in.
code: [tests/browser-unit/opfs-parallel-drain.spec.ts]
---

## Context

The ≥ 2.5× proof and the flush-overhead rows moved to the nightly lane
(`RIFTY_NIGHTLY`, the user 2026-12-08). Their stated observations come from
elsewhere: `pendingJsOverheadPct` 1.1 % (50 local rounds, WSL), quietest-window
`pendingOverheadMinPct` 1.46 % and `speedupRaw` 3.07–3.38 (11 CI candidates),
empty flush 0.03 %; the asserted `speedupNet` has no CI reading yet. Nightly
runs on main print all of them in the `PD256-ACCEPTANCE` line of
`browser-unit-chromium`.

After 5 scheduled nightly runs: read the 5 lines, replace each `observed` figure
and the "about 3.2× (3.07–3.38)" range in the spec header, ADR-0358's
2026-12-08 correction and `docs/backlog/perf/reference/pr359-opfs-overhead-accounting.md`
with the nightly's measured range; a figure whose margin falls under 2× goes to
the manager. Then delete this item.

## Open question

"Watched" has no mechanism past this item: a drop that stays above the
2.625 floor (3.2× → 2.7×) reds nothing and lives in one shard's log. Does it
need a visible drift signal (e.g. a `$GITHUB_STEP_SUMMARY` row with a
tolerance, as `isolate-host-edges` in `nightly.yml`), or is red-below-floor
the promise? Answer before deleting this item.
