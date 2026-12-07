---
area: distribution
status: draft
title: A template's pack and budget grow with the square of its depth — no ceiling declared
created: 2026-12-07
why: a 391-byte artifact (a chain of 12 000 levels) registers as a 276 MiB pack, a 6.7 GiB budget and 914 MiB RSS, and holds the embedder's event loop ~3 s; nothing in README §API bounds depth or size, so the caller cannot know before registering.
sources: [packages/isolate-host/README.md, docs/adr/distribution/0572-run-a-sandbox-over-an-immutable-template-layer-kept-out-of-the-sandbox-s-state.md, "PR #660"]
code: [packages/isolate-guest/src/template-layer.ts, packages/npm-client/src/dep-snapshot-envelope.ts, packages/isolate-guest/src/snapshot.ts, packages/isolate-host/src/template.ts, packages/isolate-host/scripts/measure-edges.mjs]
---

## Context

Finding (2026-12-07, i5-13600KF, Node v24.16.0, `smallArtifact({ ['d/'.repeat(N) + 'f']: 'x' })`):

- Pack format (`packTemplate`): each record holds its whole path (UTF-16), so a chain of N levels
  packs Σ path ≈ N² code units. N = 12 000: pack 276 MiB, registering process RSS 914 MiB; N = 3 000:
  pack 17.4 MiB. The pack goes to each worker and into each run's isolate.
- Budget (the snapshot codec's charge, ADR-0567 §7; independent of the pack format): 80 per level of
  depth and 8 per path code unit per entry, each Σ ≈ N². N = 12 000: 6.7 GiB (7 209 374 962 B: depth
  ≈ 5.8 G, path ≈ 1.2 G, records ≈ 0.3 G); N = 3 000: 431 MiB.
- README §API declares no ceiling for template depth or artifact size (`maxFsBytes` bounds only the
  sandbox's own files; the template's budget comes on top). 12 000 is a test row's own number
  (ADR-0572 R2: no recursion at 12 000 levels), not a limit.
- `registerTemplate` decodes in one synchronous block. Before PR #660:
  28–31 s at N = 12 000 (two path-addressed MemoryFs walks, O(depth) per entry; removed). After:
  about 3 s (three processes 2.94 / 3.11 / 3.22 s, load 3). Split (load ~13): `packTemplate` ~1.9 s
  (flatten + hash 12 000 full paths, 144 M code units; write 276 MiB), `templateIndex` ~1.3 s (read
  every path back per code unit); the walks ~40 ms. Both remaining phases scale with the pack's
  bytes: the floor is the format's. Watched: `scripts/measure-edges.mjs` row `registerTemplate,
  12 000 levels` (about 3 s, tolerance 3).
- The same chain as a tar with an entry per directory (an ordinary tar; rifty's producer writes none
  outside `scratch-recovery`): npm-client `validateDepSnapshotEntries` looks up every ancestor of every
  entry by a sliced path, O(N³) code units, before the decode. Gap (load 2.4): N = 1 000 0.74 s,
  2 000 5.0 s (12 000 stopped past 9 min, PR #660 review); without directory entries 0.04 / 0.13 s.

## Question

Owner's choice, not designed here:

- declare a ceiling (depth? pack bytes? budget?) with a named refusal before the decode, or
- change the pack format so a record holds its name under its parent (linear in entries) — a
  pack/state wire change across consumer and isolate (ADR-0572 §1); the budget stays N² (its depth
  and path charges price each FS call's path resolution), or
- keep it unbounded and declared as such (compat ⚠️ + README numbers).

Which one also decides whether the event-loop block at registration needs any further work.
