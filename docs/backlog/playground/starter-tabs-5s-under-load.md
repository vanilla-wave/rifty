---
area: playground
status: draft
title: m0-boot's "starter pick paints initial editor tabs" misses its 5 s bound beside another spec on a loaded machine — main's code too
created: 2026-12-07
why: a red e2e row with no assertion diff, reproduced on main's code; unknown whether CI's light lane can hit it (merge-queue ejection) or whether the 5 s bound is the user's promise or a guess
sources: [PR #651, PR #647]
code: [tests/e2e/m0-boot.spec.ts]
---

## Context

Observed 2026-12-07, local only (i5-13600KF, 20 threads), `chromium-light`, one invocation of
`tests/e2e/owner-snapshot-restore-exec.spec.ts` + `tests/e2e/m0-boot.spec.ts` on a cold
`vite --force` server:

| tree | load avg (1 min) | `m0-boot.spec.ts:166` |
|---|---|---|
| #651 head be9bb83cc | ≈ 15–22 | red (13.8 s) |
| same, glue files at origin/main | 15.2 | red (14.3 s) |
| #651 head again | 18.4 | red (13.8 s) |
| #651 head, that row alone | ≈ 15 | green ×2 (16.5, 15.9 s) |

The failure is `expect(editorTab(page, 'main.js')).toBeVisible({ timeout: 5_000 })` after the
starter pick: "element(s) not found"; the snapshot shows the shell `STARTING`. The other 11 rows
passed. The machine was shared with other sessions' static stages and measurements (load ≈ 30
seen by another thread that hour), so this is not a quiet-machine result.

## Question

Does the row also miss its 5 s on a quiet machine or on CI's light lane when it runs beside
`owner-snapshot-restore-exec` (shared dev server, cold optimizer)? If so: is "initial tabs paint
within 5 s of the pick" the product's promise (then the cause, not the bound), or a guess (then a
measured bound per `tests-within-2x-of-timeout.md`)?

Dedup: `playground/lazy-monaco-bundle-split` (the feature this row guards; no defect recorded),
`playground/worker-chunk-modulepreload` — not this failure; no match in `docs/process/traps.md`,
`docs/process/rules/flake-incidents.md` or ADR §Declined concepts (grep `m0-boot`, `starter
pick`, `initial editor tabs`, 2026-12-07).
