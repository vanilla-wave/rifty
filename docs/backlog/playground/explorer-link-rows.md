---
area: playground
status: draft
title: Explorer link rows cannot be copied, deleted, renamed or moved
created: 2026-12-09
why: The explorer shows a link with its target (ADR-0596) but offers no mutation on it, and a copy of one is refused by name; a file manager removes, renames and copies a link itself
sources: [ADR-0596]
code: [apps/playground/src/adapters/playground-project-view.ts, apps/playground/src/glue/fs-ops.ts, apps/playground/src/components/FileExplorer.tsx]
---

## Context

- Copy: `playground.files.copy(symlink)` (`playground-project-view.ts`, ProjectFiles has no
  link-creating mutation) and `playground.copyTree(symlink)` (`fs-ops.ts`) →
  `NotImplementedError`.
- Delete / rename / drag-move: no affordance — `FileExplorer.tsx` `canMutateRow` admits only
  `file`/`dir` rows (test "renders a link row … no mutation or open affordance"). No refusal
  is hit; the action is just absent. The layers below already act on the link itself, never
  its target: the project-view `deletePath` removes it by its own version (contract test
  "removes a link by its own version"), `renamePath` → owner `renameSync`, sync-mirror
  `deletePath`/`renamePath` → store `rmSync`/`renameSync` (a store never follows the final
  name). So enabling them is UI-only; copy needs a link-creating ProjectFiles mutation.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
