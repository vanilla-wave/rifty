---
area: distribution
status: draft
title: A template's pack and budget grow with the square of its depth — no ceiling declared
created: 2026-12-07
why: a 391-byte artifact (a chain of 12 000 levels) registers as a 276 MiB pack, a 6.9 GiB budget and 914 MiB RSS, and holds the embedder's event loop ~3 s; nothing in README §API bounds depth or size, so the caller cannot know before registering.
sources: [packages/isolate-host/README.md, docs/adr/distribution/0572-run-a-sandbox-over-an-immutable-template-layer-kept-out-of-the-sandbox-s-state.md, PR t3/isolate-host-template-registration-blocks]
code: [packages/isolate-guest/src/template-layer.ts, packages/isolate-guest/src/snapshot.ts, packages/isolate-host/src/template.ts, packages/isolate-host/scripts/measure-edges.mjs]
---

## Context

Finding (2026-12-07, i5-13600KF, Node v24.16.0, `smallArtifact({ ['d/'.repeat(N) + 'f']: 'x' })`):

- Pack format (`packTemplate`): each record holds its whole path (UTF-16), so a chain of N levels
  packs Σ path ≈ N² code units. N = 12 000: pack 276 MiB, budget 6.9 GiB (the snapshot codec charges
  8 per path code unit, ADR-0567 §7), registering process RSS 914 MiB. N = 3 000: pack 17.4 MiB, budget
  431 MiB. The pack goes to each worker and into each run's isolate.
- README §API declares no ceiling for template depth or artifact size (`maxFsBytes` bounds only the
  sandbox's own files; the template's budget comes on top). 12 000 is a test row's own number
  (ADR-0572 R2: no recursion at 12 000 levels), not a limit.
- `registerTemplate` decodes in one synchronous block. Before PR t3/isolate-host-template-registration-blocks:
  28–31 s at N = 12 000 (two path-addressed MemoryFs walks, O(depth) per entry; removed). After:
  about 3 s (three processes 2.94 / 3.11 / 3.22 s, load 3). Split (load ~13): `packTemplate` ~1.9 s
  (flatten + hash 12 000 full paths, 144 M code units; write 276 MiB), `templateIndex` ~1.3 s (read
  every path back per code unit); the walks ~40 ms. Both remaining phases scale with the pack's
  bytes: the floor is the format's. Watched: `scripts/measure-edges.mjs` row `registerTemplate,
  12 000 levels` (about 3 s, tolerance 3).

## Question

Owner's choice, not designed here:

- declare a ceiling (depth? pack bytes? budget?) with a named refusal before the decode, or
- change the pack format so a record holds its name under its parent (linear in entries) — a
  pack/state wire change across consumer and isolate (ADR-0572 §1), or
- keep it unbounded and declared as such (compat ⚠️ + README numbers).

Which one also decides whether the event-loop block at registration needs any further work.
