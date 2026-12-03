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
3. Patches. P1 never lose an edit, P2 never regress main, P1 wins a collision (P3). One
   enforcing mechanism per class:
   - Regression against main — an in-tree differential: main's engine frozen at 004c01d4a
     (`fixtures/main-apply-patch-004c01d4a.ts`, test-only) and this one over 4000 generated
     patches (seed 522: valid ones plus counts ±1, stripped blank context, no final newline, CRLF,
     stale/garbage numbers, prose/fences/bullets per zone, path spellings, renames, repeats).
     Every difference is claimed by one P3 class below, which asserts the outcome; an unclaimed
     difference fails, a class without a claim fails (`patch-differential.test.ts`). Readable
     examples: `fixtures/patch-corpus.json`, 75 rows with main's results (`patch-corpus.test.ts`).
   - Lost or misplaced edit — one reader gives every line one role (`readPatch`): preamble before
     the first `diff`/`---` line (anything but `@@`); between a `diff` line and `---` only the
     allow-listed git headers (`index`, `similarity`, `dissimilarity`, `rename from/to/old/new`,
     `new file mode 100644`, `deleted file mode`; `copy`, modes → `NotImplementedError`; anything
     else, edit-like or not, `patch-malformed`); hunks of exactly their counted lines — the patch
     text's final newline is the last hunk's one missing context line, as main read it; after a
     hunk, prose unless it starts with `-`, `+`, space or `\` (rejected: it cannot be told from a
     body line the counts did not take). Property: in every accepted patch each `+`/`-` line
     outside the preamble is body or a file header. Placement is ADR-0424 §7's; a hunk whose text
     is at its own header line before the previous hunk's end, or an insertion whose header is
     there, is out of order (`patch-hunk-order`). A `\ No newline` marker must end its side of
     the file's last hunk.
   - Partial write — one canonical path per file, computed once with the write's semantics
     (`projectPath` under the root): the repeat gate, pre-read, plan and write share it
     (`apply.test.ts`, every pair of 16 spellings).
   P3 classes (the differential's, with the corpus rows), main's result and why it was wrong:
   - counts smaller than the body: applied the counted lines, dropped the rest → reject;
   - a body-like line after a hunk (`- note`, `---`, an indented line, `+…`): applied, dropping
     it — could be a miscounted body line → reject;
   - prose between hunks (blank, text, fence, `Index:`): dropped the later hunks → applies all;
   - an invalid `@@` line, a `diff` line, then hunks: dropped them → reject;
   - a line in a git header that is no allow-listed header: skipped → reject;
   - an empty hunk: wrote `"\n"` → reject;
   - a rename onto an existing file: overwrote it → reject; `copy`: deleted the source →
     `NotImplementedError`; a mode header (also `new file mode 100755` with a hunk: created the
     file without its executable bit) → `NotImplementedError`; `deleted file mode` over a
     modification: ignored → reject;
   - a path in two file diffs, however spelled: planned two writes — a partial write → reject;
   - one file spelled differently on `---`/`+++`: renamed it onto itself, writing then deleting
     it → one edit;
   - a hunk before the previous one whose text is at its header line, an insertion clamped below
     the previous hunk: edited the wrong place → reject (`patch-hunk-order`);
   - a `\ No newline` marker inside a hunk: stripped the file's final newline → reject.
   Both reject, text changed: a pure rename, an empty file, a mode change (named features, were
   "no file diffs"), a repeated path, hunks out of order.
   `git apply` is an oracle (`patch-git.test.ts`), row by row, no general claim. git applies,
   rifty rejects: an invalid `@@` after a hunk, a path in two diffs, copy / pure rename / empty
   file / mode, hunks out of order, repeated text whose header points elsewhere. rifty applies,
   git rejects or reads differently: hunks without (trailing) context away from the file's
   start/end, a hunk at line 1 whose text is elsewhere, a context-free insertion mid-file (git
   appends at the end), an old-side no-newline marker on a file with a final newline, the last
   line of a file without a newline unmarked, a blank line between hunks, plain differing paths
   (rename; git patches one file in place), a path with a directory but no `a/`/`b/` (git strips
   it).
   Known limitations (main identical, no promise otherwise; backlog
   `distribution/agent-apply-patch-old-side-newline`): an old-side `\ No newline` marker is not
   checked against the file.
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
  every corpus row outside P3 plans as on main): the `glob` description; no cap note at exactly
  2000 entries / 500 matches; `glob` results and minimatch errors for patterns with glob syntax;
  `apply_patch` text for the P3 classes and the changed rejection texts of §3 —
  `malformed patch — unexpected line … after hunk …` / `… in a git header` / `… is not a
  supported git header` / `invalid hunk header …` / `hunk … without a file header` / `hunk … has
  no lines` / `file mode header disagrees …` / `rename headers disagree …` / `"\ No newline at
  end of file" …` / `quoted path is not UTF-8`, `… appears twice in the patch`, `hunk … lies
  before the previous hunk …`, `cannot create … — it already exists` for a rename,
  `NotImplementedError` features; reported paths are canonical (`./x.ts` → `x.ts`).
- The entry-graph proof sees static and literal dynamic imports; `import(variable)` it cannot.
