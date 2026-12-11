---
area: perf
status: draft
title: In the Workbench, every guest fs write the Files view or SCM can see costs time proportional to the project's file count
created: 2026-11-25
epic: node-streams-as-in-node
why: Measured while building the node:zlib goal's carrier — unpacking a 5945-file node_modules into a Workbench project did not finish in 300 s; the same files into `/tmp` of a small project unpack in 12 s
user_story: As a developer in the Workbench, I want a program that writes many files (an unpack, a generator, an install-like step) to run at fs speed, but today each write slows down linearly as the project grows, so a few thousand files take minutes
sources: [docs/backlog/perf/child-fs-write-publication-coalescing.md]
code: [packages/workbench/src/workers/workbench-project-vfs.ts, packages/workbench/src/glue/vfs-snapshot-port.ts]
---

## Context

A unit of goal `node-streams-as-in-node` (map, the write side). It has no other owner, and 9w stands on
it. It starts by establishing the cause; until then the body below is a hypothesis.


Finding, 2026-11-25, main dfad6553e, local macOS, Chromium (Playwright 1.60). Host: the
browser-unit sealed Workbench (`hidden-empty`, `persistence: 'ephemeral'`, after `npm install`).
A guest `node -e` writes 200 files of 1 KiB with `fs.writeFileSync` into each directory below,
in this order, in one project:

| target | ms per write |
|---|---|
| `/tmp/wc0` (project empty) | 1.65 |
| `wc/a` (project root) | 20.5 |
| `wc/b` (200 files already under the root) | 57.1 |
| `wc/c` (400) | 91.8 |
| `wc/node_modules/x` (600) | 118.7 |
| `/tmp/wc1` (800 under the root) | 77.1 |

Under the project root the per-write cost grows by ~0.18 ms for every 1 file already there
(`wc/a`→`wc/c`); `wc/node_modules/x` keeps growing. The last `/tmp` row (77.1 ms, lower than the row
before it, still ~47× the empty-project `/tmp`) is not explained. The first observation: carrier step 1's closure (5945 files, 34 MiB)
did not finish unpacking under the root in 300 s. Step 4 (867 files, 16.7 MiB) took 51 s
(mkdir 54 ms, write 57 ms on average). Into `/tmp` while the project stayed small (a few files), the 5945 files took 12 s; the carrier
unpacks into `/tmp/z<id>` and keeps the project small for this reason.

Where the time goes: not established, nothing was profiled. Consistent with a full owner publication
per mutation (`publishThroughCurrent(true)` → `collectSnapshot`, `workbench-project-vfs.ts`), a
walk of every non-excluded project file (`node_modules` is skipped by name at any depth,
`vfs-snapshot-port.ts:115`) — a hypothesis: the table does not single it out (the `node_modules`
and last `/tmp` rows are not what a pure walk predicts). Sibling item: `perf/child-fs-write-publication-coalescing`
(publication per 256 KiB chunk). Coalescing chunks would not remove a per-file walk.

Repro (ad-hoc, not committed): a browser-unit spec that boots the sealed Workbench as above and
per directory runs `node -e "…mkdirSync(dir,{recursive:true}); for 200: writeFileSync(dir+'/f'+i+'.js', Buffer.alloc(1024,1))"`,
timed with `Date.now()` inside the guest. No fault test: perf only, no lost write was seen.

## Cause established, part removed (2026-12-10, ADR-0599)

The cause was measured in `browser-fs-write-cost` (research report, probe branch, not merged).
Per guest `tar.x` of express into `/tmp` (7.49 s), two owner reactions per revision took most
of the time: snapshot publication ≈48 % and SCM auto-refresh ≈41 %.

ADR-0599 (`t3/owner-reacts-to-what-it-reads`) removes both reactions for any revision that
cannot change what they read. Browser-unit, `hidden-empty`, ephemeral, local WSL box shared
with other sessions; median [min–max]; load is the 1-min average at the run's start:

| workload | main | this change | frames / SCM refreshes, main → now |
|---|---|---|---|
| `tar.x` express → `/tmp`, n=3 | 8.28 s [8.12–8.55] (load 3) | 2.35 s [2.33–2.38] (load 14) | 1336 / 1336 → 0 / 0 per sample |
| `writeFileSync` express files → `/tmp`, n=3 | 9.04 s [5.18–9.31] | 0.53 s [0.51–0.54] | 722 / 722 → 0 / 0 |
| `tar.x` → gitignored `node_modules`, n=3 | 8.74 s [8.45–8.87] | 2.04 s [2.02–2.08] | 1335 / 1335 → 0 / 0 |
| `tar.x` → `node_modules`, no `.gitignore`, fresh project, interleaved, n=4 sessions | 151.8 s [128.6–212.6] | 161.7 s [117.9–257.8]; equal-load pair 128.6 → 117.9 s | 1337 / 1337 → 1 / 1337 |
| rifty installer reinstall (bu-express), interleaved A/B, n=8 | 812 ms [623–1032] | 528 ms [483–553] | 3 / 2 → 1 / 2 |

**Remainder (this item).** A write the snapshot reads, under the root outside
`node_modules`/`.git`/`dist`, still pays a full `collectSnapshot`, O(project files). A write
SCM's `status()` can see (un-ignored untracked dirs, `dist` unless ignored, any `.git` write)
still pays a full `statusMatrix`, and that grows with untracked files. The no-`.gitignore` row is
almost all SCM: dropping its 1336 frames is within noise; an earlier unpaired 203 → 113 s was load. Both are one reaction per revision. Fixing that means coalescing or an incremental
snapshot/status (`perf/child-fs-write-publication-coalescing`). The table at the top predates
this split.

**Measured `/tmp` remainder (PR #761 cross-review, 2026-12-11).** `tar.x` express → `/tmp`
publishes and refreshes nothing, yet at load ≈1 head ran +0.30–0.46 s per sample slower than the
report's `nopub+noscm` probe control (607dc4e17, 1.37–1.63 s). Owner CPU profiles, per sample:

- +16 ms is the reaction code (`#reach`, `reflectCurrent`, classifiers);
- +140 ms is owner RPC serving on paths ADR-0599 does not touch (`lstat` via `sync-mirror` in
  place of `statOrNull`, more replies), drift across the 142 main commits between the probe base
  and `cb4ed944b`;
- the rest is owner idle: the guest side, **not profiled**.

Start a next step here with a guest-worker profile. Logs and profiles:
`/home/user/rifty-npm-pnpm-research/owner-reaction-runs/` (`quiet.*`, `tmpctl.*`,
`wt-main-bench-control.diff`).

## Open findings (review round 4)

Carried verbatim from the manager's review of PR #450, round 4 (2026-11-25); owner = this unit. They close when the unit is taken into work, by its own contract and review.

- S4 (owner 7, P): «у 7 и P ноль строк, у P нет Acceptance».

## Challenge

challenge: 2026-11-25 — not run (factual capture)
