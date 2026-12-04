# ADR 0582: Project tools subpath: patch, glob and grep for hosts with their own loop

Status: Accepted
Date: 2026-12-03

> TL;DR: `@riftydev/agent/project-tools` exports the agent's patch/glob/grep/list as plain
> functions over `AgentFiles`; glob = Node's `path.matchesGlob` dialect via `minimatch` plus dot
> names; the patch engine is main's with four gates against data loss, and since the first
> hardening slice a line that may be an edit but belongs to no hunk rejects the whole patch;
> non-text files are an explicit `NonTextFileError`.

## Context

Issue #521: a host running its own model loop cannot reuse the `apply_patch`/`glob`/`grep`
engines — they exist only as Pi tools inside `createAgentSession`. User (2026-12-03): a subpath
of `@riftydev/agent`, its entry importing neither Pi nor the session; glob implements `{a,b}`
and `[ab]` (they silently matched nothing). Four review rounds of PR #522 re-engineered how
`apply_patch` reads a diff and did not converge (each round found a new instance of a lost edit,
a regression against main or a partial write); round 5 split it out: this PR keeps main's engine
with four gates, the hardening is `distribution/agent-apply-patch-grammar-hardening`.

## Decision

1. Entry `./project-tools` (`src/project-tools/index.ts`, ADR-0424 §1 correction). Functions
   take `{ files: AgentFiles, root }`; results are project-relative and structured. The session's
   tools format them; model text changes only as listed in Consequences.
2. Failures a caller can provoke are `ProjectToolError` with a stable `code` (`patch-*`,
   `path-missing`, `path-outside-root`, `path-invalid`, `not-a-file`, `not-a-directory`,
   `glob-pattern-invalid`, `grep-pattern-invalid`), `path`, `hunk`, `cause`. Host errors pass
   through. `NotImplementedError('agent.apply_patch.binary')` and `…copy` as main's convention.
3. Patches: main's engine (ADR-0424 §7: reading, placement, results, rejection texts) with four
   gates, each on the parsed patch or its paths, each a case where main destroyed data:
   - a copy that names a rename-shaped file diff (canonical old path ≠ canonical new path,
     neither side `/dev/null`): a `copy from <p>` line with canonical `p` equal to the diff's old
     path, or `copy to <p>` equal to its new path, before that diff's header — main wrote the new
     path and deleted the source → `NotImplementedError('agent.apply_patch.copy')`. The named
     paths are dropped at every `diff --git` line and file header; a copy-looking line that names
     other paths, or comes before a diff of one path, is prose, as on main;
   - a rename onto an existing file: main overwrote it → `patch-file-exists`;
   - a file in two file diffs, compared as canonical paths: main planned two writes, a partial
     write when the second failed → `patch-path-repeated`, nothing written;
   - one file spelled two ways on `---`/`+++`: main renamed it onto itself, writing then deleting
     it → one edit.
   Priority: while parsing, at each file header in patch order — a copy naming that
   rename-shaped diff, then a
   path already seen; while planning, in file order, after that file's hunks — a rename onto an
   existing file. Any error main raises earlier in the same order comes first, with main's text.
   The canonical path is computed once with the write's semantics (`projectPath` under the root)
   and keys the gate, the pre-read and the write; a path that cannot be resolved keys as written
   and fails at the pre-read, after any parse error, as on main. Results keep the diff's spelling.
   Errors carry codes (`ProjectToolError`); their messages are main's, so the agent tool's text is
   byte-identical (a quoted path that is not UTF-8 keeps the decoder's error as its cause).
   No lost edit (hardening slice 1, 2026-12-04): one reader (`readPatch`) gives every line one
   role and rejects the whole patch, before any write, rather than skip a line that may be an
   edit. Zones: prose (before the first diff; after a `format-patch` signature; after a non-git
   `diff -…` line such as `diff -u a b` or hg's `diff -r x -r y f`) is skipped, except a line
   starting `@@` — a hunk with no file header rejects. A git header (`diff --git` up to `---`)
   admits `index`, `[dis]similarity index`, `old`/`new mode`, `new file mode`, `deleted file
   mode`, `rename from`/`to` (`old`/`new`), blank lines and markdown fences; any other line
   rejects (`patch-malformed`, edit-like or not); a `copy from`/`copy to` header throws
   `NotImplementedError('agent.apply_patch.copy')` whatever it names; at `---`/`+++` a header
   contradicting the pair (`rename from`/`to` naming other paths, `new file mode` over an
   existing old side, `deleted file mode` over an existing new side) rejects; a header that
   ends with no `---`/`+++` and names a change throws — `…rename` (pure rename), `…empty-file`
   (new or deleted empty file), `…mode` (mode change). Hunks are read exactly as main read them
   (counts, a blank line as empty context, the patch text's final empty line, one trailing `\`
   marker). The lines right after a hunk, blank ones included, could be body its counts did not
   take: one starting `-`, `+`, space or `\` rejects (a miscount, a bullet `- …`, a `---` rule,
   a bare `-- ` — F5); a `format-patch` signature there — `-- ` or `--` (space trimmed)
   followed by a git version line — starts prose. The first other line ends that run (main's
   reader would fail on it, so nothing after it can be this hunk's body): from there text is
   prose, edit-like or not (a `git log -p` message, the next mail of a series, notes after a
   closing fence), a valid `@@` continues the file (main dropped that hunk), an invalid `@@`
   line rejects. Priority, in patch order: at a file header main's errors, then a
   contradiction, the copy gate, the repeat gate, then main's "no hunks"; a rejected line before
   a later header's gates. The copy gate outside a git header also matches the `---`/`+++` path
   as written: under `git diff --no-prefix` a directory `a/` or `b/` is a real path (main
   stripped it and the copy line missed — closed here; real git output is caught already by the
   copy header). The `apply_patch` tool description says "All hunks are checked before writes":
   now true — every hunk in the patch is read and matched before the first write, none skipped;
   it promises nothing about placement (below), so it is not reworded.
   Contract and proof: `patch-differential.test.ts` — main's engine frozen at 004c01d4a
   (`fixtures/main-apply-patch-004c01d4a.ts`, test-only) and this one over generated patches
   (valid ones, the distortions the review rounds used, prose — `diff`- and copy-looking
   included — in every zone, header-only diffs, contradicting headers, signatures with and
   without their space, `git log -p` and mail-series boundaries, notes after fences) from
   seeds 1–40, 1000 each: equal accept/reject, planned changes and rejection text, except inputs
   in a class. A reader written apart from the engine (`scan`) finds the first line that decides
   an input, in patch order: a no-lost-edit class (`edit-like-after-hunk`, `invalid-hunk-header`,
   `orphan-hunk`, `header-line`, `copy-header`, `header-contradiction`, `header-only`) asserts
   that line's exact rejection, or the engine's rejection of the patch cut before it when that
   fails first (the cut patch itself held to the contract); `hunk-after-prose` asserts this
   engine's result for the patch with the between-hunk prose moved after the file's hunks (held
   to main); the four gate classes then assert the gates' priority (or main's rejection, when
   the input fails before the gate). An unclaimed difference fails; each class must claim one.
   A property over the same inputs: in every accepted patch each line starting `+` or `-`
   outside a prose zone (above: before the first diff, a signature and what follows it, after a
   non-git `diff -…` line, after a line ending a hunk's run) is a file header or hunk body; the
   zones are computed by `scan`, a bare `-- ` right after a hunk is in none. Path errors and changes' spelling are pinned at the tool and VFS level (`tools.test.ts`,
   `apply.test.ts`), the classes through the agent tool on a Memory VFS (`tools.test.ts`), the
   P2 guards and reference cases in `patch-no-lost-edit.test.ts`. Readable examples:
   `fixtures/patch-corpus.json`, 75 rows. `git apply` is an oracle row by row
   (`patch-git.test.ts`), no general claim.
   Known limitations — main's engine, unchanged here; each an edit misplaced or not done, with
   `ok: true` unless marked "rejected"; each a later slice of
   `distribution/agent-apply-patch-grammar-hardening` (reproductions in its `reference/`):
   - `new file mode 100755` creates the file without its executable bit, `old`/`new mode` beside
     hunks is dropped (a mode change with no hunks throws, above);
   - a hunk out of order is searched after the previous hunk and can edit a later copy of its
     text; a top-of-file insertion after a later hunk is clamped below it;
   - a pure insertion is placed by its header number alone; a wrong number places it wrongly;
   - an empty hunk on a creation (`@@ -0,0 +0,0 @@`) writes `"\n"`;
   - `\ No newline at end of file`: a new-side marker anywhere strips the file's final newline
     (inside a hunk, or on a hunk that does not end the file); an old-side marker is not checked
     against the file; any line starting with `\` is taken as a marker;
   - copy lines outside a git header, separated from their diff by another file diff, are not
     read as a copy (the gate reads them for the next file diff only): the later rename deletes
     the source;
   - CRLF mixes: a CRLF patch adds `\r` lines to an LF file; on a CRLF file, a patch without its
     final newline leaves the last added line with `\n`;
   - git header lines with no `diff --git` line before them (a dropped diff line, or after a
     hunk's run) are prose: a rename, empty file or mode there is lost with `ok`, as on main;
   - a `diff --git` line's own paths are not compared with `---`/`+++`; a git header naming no
     change (only `index`) and no `---` is skipped.
   Rejected since slice 1 where main applied what was asked (P1 over P2, the line could be an
   edit): a line right after a hunk starting `-`, `+`, space or `\` — prose included (a bullet, a
   `---` rule, an indented note, a whitespace-only line, a custom `-- ` signature); a line
   starting `@@` that is no valid hunk header, or has no file header; a line in a git header the
   engine does not implement.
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

Rejected: re-engineering the patch reader in this PR (four review rounds, no convergence —
moved to `distribution/agent-apply-patch-grammar-hardening`). Own brace/class matcher — every
unlisted edge (sequences, `${`, `..` folding) a silent divergence from Node or a throw. Keeping the `TypeError`/`'Binary file'` sniff in `grep` — any host
bug throwing `TypeError` silently dropped files. A new package — the user chose a subpath.

## Consequences

- New runtime dependency `minimatch` (BlueOak-1.0.0; deps `brace-expansion`,
  `@isaacs/nonrecursive-glob-match`), pure JS, browser-safe.
- Installing `@riftydev/agent` still installs Pi, Workbench and SDK; only the import graph of the
  subpath is light (`entry-graph.test.ts`).
- Breaking for published custom hosts: a `read` throwing a bare `TypeError`/`'Binary file'` error
  now fails `grep`; migration: throw `NonTextFileError` or use `decodeText`.
- Model-visible text changed on purpose (everything else pinned byte-identical, `tools.test.ts`;
  every patch outside the classes plans and rejects as on main, same text): the `glob`
  description; no cap note at exactly 2000 entries / 500 matches; `glob` results and minimatch
  errors for patterns with glob syntax; `apply_patch` for the four classes — `NotImplementedError:
  Not implemented: agent.apply_patch.copy`, `cannot create … — it already exists`, `… appears
  twice in the patch`, and a plain edit where main renamed a file onto itself; since slice 1
  (no lost edit) — `malformed patch — unexpected line "<line>" after hunk <header> (outside its
  declared counts)`, `malformed patch — invalid hunk header "<line>"`, `malformed patch — hunk
  "<line>" has no file header (--- / +++) before it`, `malformed patch — "<line>" is not a git
  header line`, `malformed patch — "<--- line>" contradicts "<header line>"`, `Not implemented:
  agent.apply_patch.rename` / `.empty-file` / `.mode` (a header-only diff alone was `no file
  diffs found`), `agent.apply_patch.copy` for any copy header; and the hunk after between-hunk
  prose applied. The `apply_patch` description is unchanged.
- The entry-graph proof sees static and literal dynamic imports; `import(variable)` it cannot.
