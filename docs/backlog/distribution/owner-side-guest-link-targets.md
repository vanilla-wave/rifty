---
area: distribution
status: draft
title: What an owner-side reader does with a link whose absolute target is a guest path
created: 2026-12-09
why: A guest writes links in its namespace (ADR-0531 `/home/project`, `/tmp`, `/home/rifty`); owner-side readers follow them in the owner namespace, so an absolute target names another place or nothing; Workbench Files refuses reads through any link meanwhile
sources: [ADR-0596, ADR-0531]
code: [packages/workbench/src/workers/workbench-project-vfs-reads.ts, packages/workbench/src/workers/owner-vfs-authority-view.ts, packages/workbench/src/workers/project-terminal-namespace.ts, packages/workbench/src/workers/workbench-owner-runtime.ts]
---

## Question

A link created in the guest (`ln -s /home/project/src x`, `/tmp/…`) holds a guest absolute
path. Guest realms follow it right (`ProjectTerminalFsSync` rethrows `ELINK` with the guest
path; ADR-0596 §2). What should owner-side readers do with it — map guest→owner through the
layout, refuse by name, or something else — and does a relative target crossing a mount
differ?

## Context

Owner-side readers today:

- Workbench Files (`workbench.files.readFile` / `readdir`): a path that is, or passes, a link →
  `NotImplementedError('workbench.files.readFile(symlink)' | 'workbench.files.readdir(symlink)')`
  (`workbench-project-vfs-reads.ts` `ownEntry`) — any link, relative too. Listing a dir
  still gives the link as an entry with its target. Reached by the agent's `read`/`list` on
  the Workbench host and other Files clients. A relative target has no placement problem, so
  the refusal is wider than this question.
- Package state: `followingOwnerAuthority` (`owner-vfs-authority-view.ts`) follows in the owner
  namespace.
- Owner git: `vfsToGitFs(syncMirror())` (`workbench-owner-runtime.ts`; owner realm's view
  over the authority) — follows a link only when the repo dir is reached through one; worktree
  links are recorded as `120000`, not followed.

Not probed: which concrete guest flow writes an absolute-target link that an owner reader
then meets (npm-client writes `.bin` shims, not links: ADR-0596 §7).

## Challenge

challenge: 2026-12-09 — question capture; no premise critic (README §Challenge)
