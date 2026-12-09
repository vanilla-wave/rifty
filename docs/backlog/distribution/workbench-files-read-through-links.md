---
area: distribution
status: draft
title: Workbench Files refuses reads through a link; the explorer cannot open or expand one
created: 2026-12-09
why: Links are real in the VFS (ADR-0596); `workbench.files.readFile`/`readdir` through any link (relative too) throw by name, and an explorer link row does nothing on click
sources: [ADR-0596, ADR-0531]
code: [packages/workbench/src/workers/workbench-project-vfs-reads.ts, packages/workbench/src/workers/owner-link-realm.ts, apps/playground/src/components/file-explorer-core.ts]
---

## Context

- `workbench.files.readFile` / `readdir`: a path that is, or passes, a link →
  `NotImplementedError('workbench.files.readFile(symlink)' | 'workbench.files.readdir(symlink)')`
  (`workbench-project-vfs-reads.ts` `ownEntry`) — any link, relative too. Listing a dir still
  gives the link as an entry with its target. Reached by the agent's `read`/`list` on the
  Workbench host and other Files clients (e.g. `node_modules/express/package.json` in a pnpm
  layout).
- Playground explorer: a link row shows `name → target`; click/Enter does nothing
  (`rowActivation('link')` → `null`, `file-explorer-core.ts`): no open, no expand, no message.
- Since ADR-0596 §2 (review of PR #733) owner code can follow a guest-written link exactly:
  `ownerLinkRealm` maps a target through the active project's mounts. Files reads could follow
  with it; open question: what version/identity a read through a link reports (Files writes are
  versioned per entry; `agent.workbench.change-through-link`).

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
