---
area: distribution
status: draft
title: Agent file tools cannot edit through a link (Workbench) or show a link's target (sandbox)
created: 2026-12-09
why: Links are real in the VFS (ADR-0596); the agent's `change` on the Workbench host refuses a link, and its `list` on the sandbox host gives `link@` without the target
sources: [ADR-0596]
code: [packages/agent/src/workbench-host.ts, packages/agent/src/sandbox-host.ts, packages/agent/src/tools.ts, packages/runtime-js/src/host-fs.ts]
---

## Context

- Workbench host `files.change(path)` on a link → `NotImplementedError(
  'agent.workbench.change-through-link', path)` (`workbench-host.ts`): ProjectFiles writes are
  versioned per entry and a link's target has its own version. Reads/lists follow a link; a
  write through one is `workbench.files.*(through-link)` (`distribution/workbench-files-read-through-links`).
- Sandbox host `files.list`: `RuntimeFs` (`host-fs.ts`) has no `readlink`, so a link is listed
  as `link@` without its target (`sandbox-host.ts`; `tools.ts` prints `path -> target` only when
  the host reads it). Honest (`ls -F` shape), less than the Workbench host gives.

## Challenge

challenge: 2026-12-09 — finding capture; no premise critic (README §Challenge)
