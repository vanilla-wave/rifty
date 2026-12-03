---
area: distribution
status: draft
title: apply_patch does not check an old-side `\ No newline` marker against the file
created: 2026-12-03
why: PR #522 review — a known limitation main has identically; ADR-0582 §3 lists it
sources: [docs/adr/distribution/0582-project-tools-subpath-patch-glob-and-grep-for-hosts-with-their-own-loop.md]
code: [packages/agent/src/project-tools/patch.ts]
---

## Context

A hunk whose old side ends with `\ No newline at end of file` applies to a file that does end
with a newline (and an unmarked last line of a file without one applies too); `git apply` rejects
both (`patch-git.test.ts`, rows «an old side without newline on a file with one», «the last line
of a file without newline, unmarked»). The result is the patch's new side, so no edit is lost;
the mismatch is just not detected. Main at 004c01d4a behaves the same.

## Challenge

challenge: 2026-12-03 — not run (draft)
