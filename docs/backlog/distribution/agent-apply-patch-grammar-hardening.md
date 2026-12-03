---
area: distribution
status: draft
title: apply_patch never loses an edit — harden how the patch engine reads a diff
created: 2026-12-03
why: PR #522 rounds 1–4 established that main's engine drops or misplaces edits with `ok: true` (ADR-0582 §3 known limitations); the fix did not converge inside the export PR and was split out
user_story: As an agent (or a host on `@riftydev/agent/project-tools`), I want a patch either applied whole as written or rejected with nothing written, but today a blank line between hunks, a miscounted header or an out-of-order hunk silently loses or misplaces part of the edit
sources: [docs/adr/distribution/0582-project-tools-subpath-patch-glob-and-grep-for-hosts-with-their-own-loop.md, docs/adr/distribution/0424-headless-pi-agent-over-public-project-hosts.md]
code: [packages/agent/src/project-tools/patch.ts, packages/agent/src/fixtures/main-apply-patch-004c01d4a.ts, packages/agent/src/project-tools/patch-differential.test.ts]
---

## Context

Starting point: branch `t3/agent-apply-patch-hardening` (head 0dc25f835 of PR #522). Evidence:
`reference/agent-apply-patch-grammar-hardening.md` — every case below as a minimal reproduction
(file, patch, main's result, expected, `git apply`). The known limitations it removes are
ADR-0582 §3's (cases L1–L22 in the reference file).

Principles, in order: P1 never lose an edit — every `@@` line and every line that reads as hunk
body belongs to a hunk whose body is exactly its counted lines, or the whole patch rejects before
any write; P2 never regress main — every patch main applied with the result it plainly asks for
still applies with that result; P3 — where P1 and P2 collide P1 wins, each such case listed with
why main's result was wrong.

Why instance fixes failed (rounds 1–4, each found a new instance of the same three classes):
regression against main (round 2 gated on `git apply`, round 3 under-read the final newline) —
mechanism: the in-tree differential against main's frozen engine, many seeds, every difference
claimed by a named class that asserts the exact result; lost/misplaced edit (blank lines, header
zone, `-- `, out of order) — mechanism: one reader that gives every line one role; partial write
(two spellings of one file) — mechanism: one canonical path (landed in PR #522).

Open findings of the branch's last review, with their proposed structural fixes:
- F1 (cases F1a–F1e) an out-of-order hunk after a hunk that changes the line count lands in the
  wrong place — check order in the original file's coordinates (original `oldStart` vs the
  previous hunk's original start), no accumulated offset; F1e is the guard.
- F2 (guards F2a–F2c) classes wider than their reasons — narrow each to where its reason holds: an
  empty hunk only as a whole creation, old-side markers as main, a `-- \r` signature.
- F3 (guards F3a–F3c) a prose line starting with `diff ` opened the header zone — open it only on
  `diff --git ` (and real `diff -…` lines); blank lines and fences inside it are prose.
- F4 the branch's differential held for one seed only, and its class predicates did not assert
  results — many seeds; each class asserts the exact result; an input in several classes satisfies
  all; PR #522's `patch-differential.test.ts` asserts the gates by priority and generates inputs in
  several classes.
- F5 (case F5) the `-- ` signature exception loses a deletion — reject or document.

Acceptance carried from PR #522: the `apply_patch` tool description ("All hunks are checked before
writes…", main's text, unchanged there) is true when this lands, or reworded with it.

Review bar (manager): blocking — (1) a patch main applied correctly that the head rejects or
applies differently, outside a class with a true reason; (2) an edit lost or misplaced with
`ok: true`, or a partial write, the mechanisms should have caught; (3) a claim in ADR/README/
changelog/tool text the code does not keep. Not blocking: a wrong result main produces identically
that no document promises otherwise — listed as a known limitation.

## Challenge

challenge: 2026-12-03 — not run (draft)
