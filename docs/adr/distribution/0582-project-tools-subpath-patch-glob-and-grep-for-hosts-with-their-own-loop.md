# ADR 0582: Project tools subpath: patch, glob and grep for hosts with their own loop

Status: Accepted
Date: 2026-12-03

> TL;DR: `@riftydev/agent/project-tools` exports the agent's patch/glob/grep/list as plain
> functions over `AgentFiles`; glob = Node's `path.matchesGlob` dialect via `minimatch` plus dot
> names; patch semantics checked against `git apply`; non-text files are an explicit
> `NonTextFileError`.

## Context

Issue #521: a host running its own model loop cannot reuse the `apply_patch`/`glob`/`grep`
engines — they exist only as Pi tools inside `createAgentSession`. User (2026-12-03): a subpath
of `@riftydev/agent`, its entry importing neither Pi nor the session; glob implements `{a,b}`
and `[ab]` (they silently matched nothing). Review of PR #522 (round 1) found the patch
guarantee "every hunk validated before any write" false in four cases and the failure shapes
loose.

## Decision

1. Entry `./project-tools` (`src/project-tools/index.ts`, ADR-0424 §1 correction). Functions
   take `{ files: AgentFiles, root }`; results are project-relative and structured. The session's
   tools format them; model text changes only as listed in Consequences.
2. Failures a caller can provoke are `ProjectToolError` with a stable `code` (`patch-*`,
   `path-missing`, `path-outside-root`, `path-invalid`, `not-a-file`, `not-a-directory`,
   `glob-pattern-invalid`, `grep-pattern-invalid`), `path`, `hunk`, `cause`. Host errors pass
   through. Git features the engine does not implement: `NotImplementedError('agent.apply_patch.
   <binary|copy|mode|rename-without-hunks|empty-file>')`.
3. Patches: a strict subset of `git apply` (no flags) — where rifty applies a patch, the tree
   equals git's (`patch-git.test.ts`: every accepted construct, both-reject rows, each divergence
   asserting both). Chokepoints: the grammar consumes every line (preamble before the first file;
   then per file a `diff` line + allowed git headers, `---`/`+++`, hunks of exactly their counted
   lines, `\ No newline` markers; trailing blank lines) or rejects (`patch-grammar.test.ts`, every
   gap); each path appears once (`patch-path-repeated`); git extended headers are an allow-list
   (`index`, `similarity`, `dissimilarity`, `rename from/to` with hunks, `new file mode 100644`,
   `deleted file mode`). Placement as git: a hunk at line ≤1 anchors at the start, one without
   trailing context at the end, else the header's new-side line, else the one place its text
   occurs; the old side's final newline must match. A rename writes the new path, then deletes
   the old. git applies, rifty rejects:
   - an invalid `@@` line after a valid hunk (git drops it and what follows);
   - text between file diffs, incl. `Index:`/`===` lines;
   - a path in two file diffs (two diffs of one file, create then delete, swap or edit + rename);
   - `copy from/to`, a rename without hunks, an empty new/deleted file, a mode change or an
     executable new file, a binary patch (NotImplementedError);
   - plain `---`/`+++` whose paths differ (git patches one of them in place);
   - a path with a directory but no `a/`/`b/` prefix (git strips its first directory), an
     absolute path, a quoted path that is not UTF-8;
   - an anchored hunk whose old text also occurs elsewhere when the header does not point at the
     anchor (git takes the anchor); old text occurring more than once, none at the header line
     (git takes the nearest);
   - a context-free insertion before end of file (git appends it at the end).
   rifty applies, git rejects: none known.
4. `applyPatch` failure after writes began: `{ ok: false, applied, path, written, error }`;
   `written: 'no'` only when rifty refused the write (`patch-changed`), else `'unknown'`. A host's
   own outcome field (Workbench `mutationOutcome`) is not read — it may describe another operation
   (a parent `mkdir`); the host's error stays in `error`. Contract: `AgentFiles.change` calls the
   transform again only if its last result was not written.
5. Glob: `minimatch@11.0.3` with Node's `matchesGlob` options (`nonegate`, `nocomment`,
   `windowsPathsNoEscape`, `optimizationLevel: 2`) plus `dot: true`; case-sensitive. Authority:
   Node 24.16 `path.posix.matchesGlob`, differential `glob.test.ts`. Dot names keep matching (pre-
   #521 behavior). Narrowed as Node does: `a**b` stays in one segment, `\` is a separator, glob
   syntax is never literal — `[` is written `[[]`; braces around a comma always expand, so such a
   name is matched with `?` in their place. Limits are minimatch's and the engine's: pattern
   length 64 KiB, extglob nesting bounded by the JS stack (varies by environment), brace expansion
   synchronous and cut at 100000 alternatives — all as in Node; a failing pattern is
   `glob-pattern-invalid`.
6. `AgentFiles.read` rejects a non-text file (NUL byte, invalid UTF-8) with `NonTextFileError`;
   `grep` skips exactly those. In-repo hosts use `decodeText`; tool text renders the decoder's
   error as before.
7. Caps: walks stop at 2000 entries, grep at 500 matches; `capped` only when something was left
   out (`'matches'` wins when both bounds apply; an excluded-only or empty directory past the bound
   still counts as an entry).

Rejected: own brace/class matcher — every unlisted edge (sequences, `${`, `..` folding) a silent
divergence from Node or a throw. Keeping the `TypeError`/`'Binary file'` sniff in `grep` — any host
bug throwing `TypeError` silently dropped files. A new package — the user chose a subpath.

## Consequences

- New runtime dependency `minimatch` (BlueOak-1.0.0; deps `brace-expansion`,
  `@isaacs/nonrecursive-glob-match`), pure JS, browser-safe.
- Installing `@riftydev/agent` still installs Pi, Workbench and SDK; only the import graph of the
  subpath is light (`entry-graph.test.ts`).
- Breaking for published custom hosts: a `read` throwing a bare `TypeError`/`'Binary file'` error
  now fails `grep`; migration: throw `NonTextFileError` or use `decodeText`.
- Model-visible text changed on purpose (everything else pinned byte-identical, `tools.test.ts`):
  the `glob` description; no cap note at exactly 2000 entries / 500 matches; `glob` results for
  patterns with glob syntax and its minimatch errors (were an empty result); `apply_patch` errors
  for every patch main applied and rifty now rejects — §3's divergences and git's own rejections
  (anchoring, final newline, stray or blank lines, counts smaller than the body, differing plain
  paths): `malformed patch — …`, `… appears twice in the patch`, `NotImplementedError` features,
  `… (final newline)`, `hunk … does not match …`; a truncated hunk
  (`ends before its declared counts`, was a mismatch), a rename onto an existing file and an empty
  creation hunk (rejected; were an overwrite and a `"\n"` file).
- The entry-graph proof sees static and literal dynamic imports; `import(variable)` it cannot.
