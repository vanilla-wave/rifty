---
area: distribution
status: ready
title: apply_patch never loses or misapplies an edit — harden how the patch engine reads a diff
created: 2026-12-03
why: PR #522 rounds 1–4 established that main's engine drops or misplaces edits with `ok: true` (ADR-0582 §3 known limitations); the fix did not converge inside the export PR and was split out
user_story: As an agent (or a host on `@riftydev/agent/project-tools`), I want a patch either applied whole as written or rejected with nothing written, but today a miscounted header, an out-of-order hunk or a newline marker silently misplaces or changes part of the edit
sources: [docs/adr/distribution/0582-project-tools-subpath-patch-glob-and-grep-for-hosts-with-their-own-loop.md, docs/adr/distribution/0424-headless-pi-agent-over-public-project-hosts.md]
code: [packages/agent/src/project-tools/patch.ts, packages/agent/src/fixtures/main-apply-patch-004c01d4a.ts, packages/agent/src/project-tools/patch-differential.test.ts]
---

## Context

Evidence: `reference/agent-apply-patch-grammar-hardening.md` — every case as a minimal
reproduction (file, patch, main's result, expected, `git apply`); F = round-4 findings, L = ADR-0582
§3 known limitations. The first attempt (branch `t3/agent-apply-patch-hardening`, 0dc25f835) is a
quarry, not a base: anything taken from it is re-justified per slice.

Principles, in order: P1 never lose an edit — every `@@` line and every line that reads as hunk
body belongs to a hunk whose body is exactly its counted lines, or the whole patch rejects before
any write; P2 never regress main — every patch main applied with the result it plainly asks for
still applies with that result; P3 — where P1 and P2 collide P1 wins, each such case a named class
with why main's result was wrong.

Why the single PR failed (rounds 1–4, each a new instance of the same three classes): regression
against main, lost/misplaced edit, partial write. Mechanisms: the in-tree differential against
main's frozen engine (every difference claimed by a class asserting the exact result), one reader
giving every line one role, one canonical path (landed in PR #522). Hence slices, one behavior
each, each its own PR with the differential extended by its classes.

Slices:
1. **No hunk lost or misapplied, no miscounted body drops an edit** — PR #527, under review.
   Narrowed by the manager after review rounds 1–3 (B1/A: a hunk read past prose or a blank line
   landed in the wrong file; B2: uncounted context is no edit; C/D: an edit behind blank or
   context lines was dropped): (1) every `@@` line is a hunk of a file whose header was read —
   the hunks of one file follow one another directly — or the patch rejects; (2) a body is
   exactly its counts, and its tail — the maximal run of lines after it that read as body (space,
   `-`, `+`, `\`, empty) — holds no edit (`-`/`+`, bare `-- `) and no `@@` follows it; (3) a git
   header is one zone from `diff --git` to the next pair, git diff header, `@@` or end — header
   lines anywhere in it are its own (a copy throws), prose is skipped; a pair keeps it (checked
   against it; an edit-like line in the zone then rejects), anything else throws its feature; (4) everything else is prose, as on main. L1–L8, L18–L21, F5 rejected or applied
   whole (L1 and L2 rejected); F2a, F2c, F3a–c guards kept; the `--no-prefix` copy under
   `a/`/`b/` closed. ADR-0582 §3.
2. **Hunk order** — F1a–F1e, L17-adjacent clamp (F1d): check order in the original file's
   coordinates, F1e as guard.
3. **Pure insertion placement** — L17.
4. **`\ No newline` markers** — L11–L14, F2b as guard.
5. **CRLF mixes** — L15, L16.
6. **Mode and empty creation** — L9 (executable bit), `old`/`new mode` beside hunks, L10.
7. **Git header lines outside a git header** — L22 (copy lines separated from their diff), and
   rename / new-file / mode lines with no `diff --git` before them (prose, lost with `ok` as on
   main); a header-only change followed by prose and another file's `---`/`+++` pair, which is
   read as that file's header (the change lost with `ok`, as on main; review round 4, S-B).
8. **Edits after prose** — an edit-like line after a line that ended a hunk's tail, with no `@@`
   before it (review round 1, S1: `...` then `-h`/`+H`): prose today, lost with `ok` as on main;
   telling it from `git log -p` messages, mail series and notes after a fence needs its own
   evidence. Also a second file's header dropped with nothing in its place (round 3, N-f): its
   hunk reads as the previous file's next hunk, as on main — undecidable from the text alone.

## Challenge

challenge: 2026-12-04 — clear (existing-baseline repair: no premise critic, README §Challenge)

## User scenario

A host on `@riftydev/agent/project-tools` (or the `apply_patch` agent tool) gets a model's answer
with a diff of `x.txt`, then a blank line or `Now y.txt:`, then the next diff with its header dropped
or mangled (`---a/y.txt`): `applyPatch(project, patch)` on main returns `ok: true` with y's hunk dropped.
After slice 1 it throws `ProjectToolError('patch-malformed')` naming that hunk, nothing written —
it never writes y's hunk into `x.txt`. A hunk whose counts are one context line short still
applies as on main.

## Acceptance

1. Slice 1: every reference case L1–L8, L18–L21, F5 rejected before any write or applied whole;
   review round 1's B1, B2, S2, N2, N3 rows and real `git format-patch` of a rename, a mode change
   and an empty file as decided; F2a, F2c, F3a–c and a format-patch series byte-identical to main — `patch-no-lost-edit.test.ts`,
   through the agent tool on a Memory VFS in `tools.test.ts` → ADR-0582
2. Slice 1: the differential (seeds 1–40 × 1000) — no difference from main outside a class; each
   class asserts its exact result; the property "every `@@` line of an accepted patch is a hunk
   that took exactly its counts, and no `-`/`+` line stands right after a hunk body" holds →
   ADR-0582
3. Each later slice: its L/F cases decided (fixed, or rejected with a named reason), its classes
   added to the differential, the known-limitations list in ADR-0582 §3 and the README shrinking
   by exactly what it closes → ADR-0582

## Reference contract

- Oracle: main's engine frozen at 004c01d4a (`fixtures/main-apply-patch-004c01d4a.ts`) for P2;
  `git apply` 2.50 row by row (`patch-git.test.ts`), no general claim.
- Mechanism: none reused; the engine is rifty's.

## Parity cases

1. Main's result for every generated input outside a class, seeds 1–40 (`patch-differential.test.ts`) → ADR-0582
2. Main's result for the readable corpus rows outside the P3 rows (`patch-corpus.test.ts`) → ADR-0582

## Out of scope

- Pure rename (no hunks): `NotImplementedError('agent.apply_patch.rename')`.
- Empty new/deleted file (no hunks): `NotImplementedError('agent.apply_patch.empty-file')`.
- Mode change (no hunks): `NotImplementedError('agent.apply_patch.mode')`.
- Copy: `NotImplementedError('agent.apply_patch.copy')`; binary: `…binary`.

## Decisions

- Slice 1 claim (manager, after review round 1): no hunk lost or misapplied, no miscounted body drops an edit — rules 1–4 above; the strong "no edit lost" is not kept (slice 8).
- Slice 1 (manager, round 2): nothing may stand between hunks of one file — a blank line, prose or a mangled or dropped header makes the next `@@` an orphan (B1, A); reference L1/L2 now reject: main dropped the hunk and nothing says which file it belongs to.
- Slice 1 (manager, round 3): a body's tail is the maximal run of lines after it that read as body (space, `-`, `+`, `\`, empty); a `-`/`+` in it rejects, an `@@` after it rejects (B2, C, D); accepted cost: an unfenced patch, a blank line (or an indented note), then a `- bullet` or `---` rule rejects.
- Slice 1: a `git format-patch` signature is `-- ` or `--` followed by a git version line; a bare `-- ` right after a body rejects (F5); a custom signature there rejects.
- Slice 1 (manager, rounds 2–6): a git header is one zone from `diff --git` to the first `---`/`+++` pair, git diff header (`diff --git`/`--cc`/`--combined`), `@@` or end; every line classified the same wherever it stands — header lines are the header's (B-C: a copy after a blank line throws), prose is skipped; a pair keeps the header (B, B1, B1′: main's result) and an edit-like line in the zone then rejects; anything else throws its feature (S-2: `git log -p`; S-1: `git show` of a merge). Stop condition (manager, round 6): another hole in the zone takes the header zone out of this slice — main's header reading plus the four gates, the header classes to their own slice. Checked over 1,797 `git log -p` windows of this repo's history: no reject of real output beyond header-only commits.
- Slice 1: only `diff --git` opens a git header; another `diff -…` line ends the file's hunks and is prose (between a git header and its pair it is skipped).
- Slice 1: any `copy` header anywhere in a git header zone throws; outside, the gate also compares the path as written (`--no-prefix` under `a/`).
