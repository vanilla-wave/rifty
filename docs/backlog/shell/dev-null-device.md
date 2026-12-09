---
area: shell
status: draft
title: `cmd > /dev/null` discards stdout as a real machine does
created: 2026-12-09
why: "`> /dev/null` is in countless npm scripts (`node --version > /dev/null && …`, `> /dev/null 2>&1` forms); rifty fails the command with `redirect write failed: /dev/null: ENOENT`, exit 1, and no named gap or compat row"
sources: [docs/backlog/shell/fd-redirects.md, docs/public/compat/shell.md]
code: [packages/shell/src/shell.ts, packages/vfs/src]
---

## Context

Found in cross-review of PR #729 (2026-12-09). Oracle, Node 24.16.0 `exec`:

```console
node --version > /dev/null && echo v   → v   (exit 0)
```

rifty (parity harness, `exec`, head 385e362df): exit 1, stderr
`node: redirect write failed: /dev/null: ENOENT: /dev/null [EREDIRECT]` — the
VFS has no `/dev/null`, so the `>` redirect (fd 1, implemented) writes a missing
path. Loud, but under an unrelated message instead of a named gap. Neighbour:
`shell/fd-redirects` owns `2>/dev/null` / `>&` (other fds, refused as
`shell.fd-redirect`); this item is the device itself, for every redirect form
and for `< /dev/null`.

## Question

A `/dev/null` device in the VFS (every reader: shell redirects, `fs`, child
stdio) or a shell-only redirect target? Settled at pickup against who reads it.
