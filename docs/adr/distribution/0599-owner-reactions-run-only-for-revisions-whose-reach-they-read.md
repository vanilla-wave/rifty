# ADR 0599: Owner reactions run only for revisions whose reach they read

Status: Accepted
Date: 2026-12

> TL;DR: Each owner journal record carries its reach (changed subtree roots); the Files
> publisher and SCM auto-refresh skip a revision whose reach they provably don't read.

## Context

Every mutating guest fs RPC raised the owner tree revision, and every revision ran two
reactions: a full Project VFS state frame (ADR-0275) and an SCM auto-refresh (`statusMatrix`).
Measured: ≈48 % and ≈41 % of a guest `tar.x` of express into `/tmp` (7.49 s, 12 ms/file) —
paid even when neither the frame nor SCM's answer could change (`/tmp`, `$HOME`, ignored
`node_modules`). ADR-0275 batches revisions per frame already; it never required one frame per
revision.

## Decision

1. **Reach.** `OwnerVfsAuthority` records, per journal record, the subtree roots whose entry,
   bytes or metadata changed (ancestors implied; a remove/move records its own paths). `null`
   when a path's ancestor is not a known directory — never narrowed by guessing.
2. **Files frame.** Pending records are published iff they carry a project structural fact,
   an unbounded reach, or a reach path `collectSnapshot` reads (project root or ancestor; a
   project top-level entry; anything not below a top-level `SNAPSHOT_EXCLUDE_DIRS` dir).
   Otherwise they are consumed without a frame: cursor acknowledged, listeners notified. The
   next frame still chains `fromTreeRevision` = the page's last accepted revision and carries
   every structural fact since it. Commit ACKs and snapshot requests always emit.
3. **SCM.** After a failed read, retry on the next revision or explicit recovery (ADR-0285).
   With a valid answer, refresh only if a dirty path may change `status()`.
   Outside the repo: never. `.git/**`, any `.gitignore`, the root, or `null`
   reach: always. Else Git's own prune decides: `git.statusSkips(path)` = ignored, nothing
   tracked under it in the index, absent from `HEAD` — the exact condition under which
   `statusMatrix` returns `null` and never descends. Skip verdicts are memoized until the
   next refresh or any always-refresh write (only those change the inputs).
   Git follows a `.git` link or `gitdir:` file, so its metadata may live outside the repo: while
   `.git` is not a plain directory tree (a link, a file, or a link inside), nothing is skipped
   (probed once per memo lifetime). A `.gitignore` link is not followed by Git ≥ 2.32;
   isomorphic-git follows it (backlog `shell/git-gitignore-link-followed`).

## Consequences

- `/tmp`, `$HOME`, private owner area, ignored `node_modules`: 0 frames, 0 refreshes.
  `dist`/`.git`/unignored `node_modules`: 0 frames; SCM still refreshes (its answer changes,
  or `.git` reads aren't modelled).
- Writes that do change the frame or SCM still pay one reaction per revision: coalescing them
  is a separate decision (backlog `perf/child-fs-write-publication-coalescing`).
- Removes/renames under excluded dirs still publish (structural facts reach Documents).
- New `Git.statusSkips` facade method; its oracle is `status()` itself.
