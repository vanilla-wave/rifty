---
area: distribution
status: draft
title: Workbench Files refuses writes through a link; the explorer cannot open or expand one
created: 2026-12-09
why: Links are real in the VFS (ADR-0596); Files reads follow them, but a page write through a link is a named gap and an explorer link row does nothing on click
sources: [ADR-0596, ADR-0531]
code: [packages/workbench/src/workers/owner-vfs-authority.ts, packages/workbench/src/workbench/project-file-boundary.ts, apps/playground/src/components/file-explorer-core.ts]
---

## Context

- `files.readFile` / `readdir` follow a link (on the way and final) in the project's guest
  namespace (`workbench-project-vfs-reads.ts`, `ownerLinkRealm`); a read through one reports the
  version of what it read.
- A page commit a link would carry elsewhere — a link on the way, or `writeFile` onto a final
  link (write(2) follows it) — is `NotImplementedError('workbench.files.<write|mkdir|remove|
  rename>(through-link)' | 'workbench.files.write(symlink)')` (`owner-vfs-authority.ts`
  `#assertUnlinked`): commits are versioned by the path they name. So an editor document opened
  through a link (terminal file link, owner read) cannot be saved; the same file saves at its
  real path. `rm`/`rename` of a final link take the link itself (no gap).
- The public boundary sanitizes owner failures (`projectFileFailure`): the gap reaches a Files
  client as `ProjectFileOperationError(... failed (unknown))`, without the feature name.
- Playground explorer: a link row shows `name → target`; click/Enter does nothing
  (`rowActivation('link')` → `null`, `file-explorer-core.ts`): no open, no expand, no message.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
