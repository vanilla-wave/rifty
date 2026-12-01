---
area: distribution
status: draft
title: A host op over a template costs the entries touched and changed, not the bytes it writes
created: 2026-12-01
why: The layer (ADR-0572) counts and walks the template entries a sandbox touched since its last run plus those of every template directory it changed; the user accepted that bound 2026-11-29 («ок») with this trigger item.
sources: [ADR-0572, docs/backlog/distribution/reference/isolate-host-template-layer/README.md, docs/backlog/distribution/isolate-host-sandbox-template-layer.md]
code: [packages/isolate-host/src/sandbox.ts, packages/vfs/src/layered-fs-sync.ts, packages/isolate-guest/src/template-layer.ts]
---

## Context

Measured 2026-12-01, linux-x64, the four libraries (8 748 entries, 789 directories), public API
(`reference/isolate-host-template-layer/bound.mjs`, `runs/bound.txt`, PR #517 after its review): a `list` of everything 37 ms and 3 731 KiB idle (248 KiB after the
next run's boundary); a file written into every directory 4.3 s (0.8 ms each at first, 9.9 at the last: each host write counts the whole state against
the cap); then a host write 12–13 ms and an empty `exec` 288–320 ms, 2.9–3.2 × the untouched 101. Before the review's rework: 54 ms, 4 786 KiB, 14.8 s, 39 ms, 351–360 ms.

Ordinary use (the review of PR #517): pdf, docx, pptx and xlsx, two runs each, touch 0 template entries (state 540 B … 84 KB); a full walk by the guest adds 0 (reads are not
state); a write into `/node_modules/.cache` 182 rows, 27 KB.

Against what the user was shown (§Question of the layer's item; a macOS probe): «Потолок для четырёх библиотек — 32 мс и 4,3 МБ на песочницу» — the walk and the idle
memory here are 37 ms and 3.6 MiB. The `exec`'s growth and the writes' were not in that question; the manager takes them to the user (2026-12-01). Before the layer a host write
took ~168 ms, every `exec` ≥ 1.2 s and an idle sandbox 86 MiB, so for those no case is worse than it was; a whole walk by `list` was not measured before (0.03 ms a directory then).

Inferred from this one template, not measured at others: ≈ 1.5 µs per entry a host write (so quadratic over a sequence of writes into different directories), ≈ 0.4 KiB idle per entry.

## Question

Owner: user for whether the growth of `exec` and of the writes stays inside the bound accepted 2026-11-29 (not asked yet); owner: agent for N and M:
proposed N = 20 000 touched + marked entries in one sandbox (a host write ≈ 30 ms, inferred) and M = 16 MiB idle per sandbox — the agent's numbers.
Candidates, none chosen: a count kept per sandbox; ADR-0572's directory delta with per-entry lookup, checked by probe G's generator and mutants.

Owner: distribution (isolate host). Trigger: a consumer's sandbox past N or M (the accepted option's); the agent's addition: a template of more than 20 000 entries.

## Challenge

challenge: 2026-12-01 — final written-result check by a fresh reader on the first numbers: findings 7–10 folded; a second one on the re-measured numbers: one correction folded (1.3 → 1.2 s).
