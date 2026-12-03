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
and `[ab]` (they silently matched nothing). Review of PR #522 found hunks silently dropped by
the parser and the failure shapes loose; round 3 restored main's placement after a git-gated
engine rejected patches main applied correctly.

## Decision

1. Entry `./project-tools` (`src/project-tools/index.ts`, ADR-0424 §1 correction). Functions
   take `{ files: AgentFiles, root }`; results are project-relative and structured. The session's
   tools format them; model text changes only as listed in Consequences.
2. Failures a caller can provoke are `ProjectToolError` with a stable `code` (`patch-*`,
   `path-missing`, `path-outside-root`, `path-invalid`, `not-a-file`, `not-a-directory`,
   `glob-pattern-invalid`, `grep-pattern-invalid`), `path`, `hunk`, `cause`. Host errors pass
   through. Git features the engine does not implement: `NotImplementedError('agent.apply_patch.
   <binary|copy|mode|rename-without-hunks|empty-file>')`.
3. Patches. Order of principles: P1 never lose an edit; P2 never regress main; P1 wins a
   collision (P3, listed). P1: every `@@` line and every line that reads as hunk body (` `, `+`,
   `-`, `\`) belongs to a hunk whose body is exactly its counted lines, or the whole patch
   rejects; lines that cannot be an edit — fences, blank lines, `diff`/`index`/`Index:`/`===`
   lines, prose, a trailing `-- ` signature — are skipped before, between and after file diffs
   (`patch-grammar.test.ts`: every gap, both kinds). Each path appears once
   (`patch-path-repeated`). Git extended headers: `rename from/to` (with hunks), `new file mode
   100644`, `deleted file mode` are used; `copy`, modes, a rename without hunks, an empty file
   throw `NotImplementedError` (main ignored them — the change was lost). P2: ADR-0424 §7 placement
   (exact text at the header line with the carried offset, else the single place at/after the
   previous hunk; ambiguity rejects), `a/`/`b/` stripped, other paths literal, differing
   `---`/`+++` rename (new path written, then old deleted). Proof: `fixtures/patch-corpus.json`,
   58 model-style patches with main's results (engine at 004c01d4a, generated once) — every row
   equal (`patch-corpus.test.ts`) except P3, where main's result was wrong:
   - counts smaller than the body: main applied the counted lines and dropped the rest;
   - a blank or prose line between hunks: main dropped the later hunks (now applied);
   - an invalid `@@` line after a hunk: main dropped the hunk after it (now rejects);
   - a rename onto an existing file: main overwrote it; a `copy` with a hunk: main deleted the
     source (now reject);
   - two diffs of one file: main planned two writes — a partial write (now rejects);
   - an empty hunk (`@@ -0,0 +0,0 @@`): main wrote `"\n"` (now rejects);
   - a pure rename, an empty file, a mode change: main reported "no file diffs" (now names the
     feature); a truncated hunk: main padded it with the patch's final newline and reported a
     mismatch (now "body does not match its declared counts").
   `git apply` is an oracle, not a gate (`patch-git.test.ts`): where both apply, the same tree.
   git applies, rifty rejects: an invalid `@@` line after a hunk, a path in two file diffs (two
   diffs of one file, swap, create then delete), copy / pure rename / empty file / mode,
   hunks out of order, repeated text with a header pointing elsewhere (git takes the anchor or the
   nearest). rifty applies, git rejects or reads differently: context-free or trailing-context-
   free hunks away from the file's start/end and a hunk at line 1 whose text is elsewhere (git
   anchors them), a context-free insertion mid-file (git appends at the end), an old-side final
   newline that disagrees with the file, a blank line between hunks, plain differing paths (git
   patches one file in place), a path with a directory but no `a/`/`b/` (git strips it, `-p1`).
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
- Model-visible text changed on purpose (everything else pinned byte-identical, `tools.test.ts`;
  every applying corpus row plans as on main): the `glob` description; no cap note at exactly
  2000 entries / 500 matches; `glob` results and minimatch errors for patterns with glob syntax;
  `apply_patch` text for the P3 rows (§3) — now applied (blank/prose between hunks) or rejected
  (`… appears twice in the patch`, `malformed patch — invalid hunk header …`, `malformed patch —
  unexpected line … after hunk …`, `cannot create … — it already exists`, `malformed patch — hunk …
  has no lines`, `NotImplementedError` features, `body does not match its declared counts` for a
  truncated hunk).
- The entry-graph proof sees static and literal dynamic imports; `import(variable)` it cannot.
