# ADR 0582: Project tools subpath: patch, glob and grep for hosts with their own loop

Status: Accepted
Date: 2026-12-03

> TL;DR: `@riftydev/agent/project-tools` exports the agent's patch/glob/grep/list as plain
> functions over `AgentFiles`; glob = Node's `path.matchesGlob` dialect via `minimatch` plus dot
> names; the patch engine is main's with four gates against data loss, and since the first
> hardening slice no hunk is lost or misapplied and no miscounted body drops an edit; non-text
> files are an explicit `NonTextFileError`.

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
   - a copy: any `copy from`/`copy to` line inside a git header zone (rule 3 below, wherever it
     stands in the zone) — and, outside one, a copy line naming a rename-shaped file diff
     (canonical old path ≠ canonical new path, neither side `/dev/null`): `copy from <p>` equal
     to the diff's old path or `copy to <p>` equal to its new path, spelled with or without the
     `a/`/`b/` prefix, before that diff's header — main wrote the new path and deleted the source
     → `NotImplementedError('agent.apply_patch.copy')`. Outside a zone the named paths are
     dropped at every `diff --git` line and file header; a copy-looking line there that names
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
   No hunk lost or misapplied, no miscounted edit dropped (hardening slice 1, 2026-12-04): one
   reader (`readPatch`) gives every line one role and rejects the whole patch, before any write:
   1. Every `@@` line is a hunk of a file whose header was read, or the patch rejects: an invalid
      `@@` line anywhere; a valid one with no `---`/`+++` before it, or with anything between it
      and the previous hunk of its file — a blank line, prose, a `diff` line, a mangled or
      dropped header of the next file (main dropped such a hunk; nothing in the patch says which
      file it belongs to, and reading it as the previous file's would write it there). The hunks
      of one file follow one another directly.
   2. A hunk's body is exactly its counted lines, read as main read them (a blank line as empty
      context, the patch text's final empty line, one trailing `\` marker). Its tail — the
      maximal run of lines after it that read as body: a space, `-`, `+` or `\` first, or an
      empty line — holds no edit: a `-`/`+` line in it, a bare `-- ` included (F5), that is no
      `format-patch` signature (`-- ` or `--` followed by a git version line) rejects, one its
      counts did not take — a lone `+++` line included; an `@@` line right after a non-empty tail
      rejects (rule 1). A tail of context, markers and empty lines keeps main's result. A
      `---`/`+++` pair and a signature end the tail first (so `--- a/y` after a hunk of `x` opens
      the next file); otherwise the first line that does not read as body ends it.
   3. A git header is one zone, from a `diff --git` line to the first of: a `---`/`+++` pair, a git
      diff header (`diff --git`, `diff --cc`, `diff --combined`), an `@@` line, the end. Every line
      in it is classified the same way wherever it stands: a header line of a kind the engine knows
      (`index`, `[dis]similarity index`, `old`/`new mode`, `new file mode`, `deleted file mode`,
      `rename from`/`to` (`old`/`new`), `copy from`/`to`) is the header's — a copy throws
      `NotImplementedError('agent.apply_patch.copy')` whatever it names, the others are recorded
      (of duplicate `rename from` / `rename to` lines the last counts, as in git; it is the one
      checked against the pair); blank and whitespace-only lines, prose, fences, a signature and
      non-git `diff -…` lines are skipped; a line that reads as an edit (`-`, `+`, `\`, a leading
      space with content) is judged where the zone ends. Then:
      - a pair ends it → the header keeps that pair, as on main: the next pair, checked against
        the header (a `rename from`/`to` naming other paths, `new file mode` over an existing old
        side, `deleted file mode` over an existing new side rejects as a contradiction — so
        another file's pair rejects); an edit-like line in the zone rejects (`patch-malformed`):
        it stands between the header and its pair;
      - anything else ends it → a header that names a change throws `…rename` (pure rename),
        `…empty-file` (new or deleted empty file) or `…mode` (mode change); the zone's other
        lines belong to the next section (a `git log -p` or `git show` commit, a `format-patch`
        mail). A second `diff --git` before the pair counts here — git itself reads the first
        header as header-only.
      A non-git `diff -…` line outside a git header (`diff -u a b`, hg's `diff -r x -r y f`) ends
      the previous file's hunks and is prose. The zone is one block in `readPatch` with
      `gitHeaderLine`, `headerOnly` and `contradiction`: taking it out leaves main's reading.
   4. Everything else is prose, as on main — including edit-like text after a line that ended a
      hunk's tail, with no `@@` before it: it cannot be told from a `git log -p` message, the next
      mail of a series or notes after a fenced answer (known limitation below).
   Priority, in patch order: at a file header main's errors, then a contradiction, the copy gate,
   the repeat gate, then main's "no hunks"; a rejected line before a later header's gates. The
   copy gate outside a git header also matches the `---`/`+++` path as written: under `git diff
   --no-prefix` a directory `a/` or `b/` is a real path (main stripped it and the copy line
   missed — closed here; real git output is caught already by the copy header). The `apply_patch`
   tool description says "All hunks are checked before writes": this slice makes exactly that
   true — every `@@` line is a hunk matched before the first write or the patch rejects; it says
   nothing about other lines or placement, and is not reworded.
   Contract and proof: `patch-differential.test.ts` — main's engine frozen at 004c01d4a
   (`fixtures/main-apply-patch-004c01d4a.ts`, test-only) and this one over generated patches
   (valid ones, the distortions the review rounds used, prose — `diff`-, copy-, heading- and
   bullet-looking — in every zone including between files, dropped and mangled file headers,
   header-only diffs, contradicting headers, signatures with and without their space, `git log
   -p` and mail-series boundaries, notes after fences) from seeds 1–40, 1000 each: equal
   accept/reject, planned changes and rejection text, except inputs in a class. A reader written
   apart from the engine (`scan`, the four rules) finds the first line that decides an input, in
   patch order: a class (`miscounted-edit`, `invalid-hunk-header`, `orphan-hunk`, `header-line`,
   `copy-header`, `header-contradiction`, `header-only`) asserts that line's exact rejection, or
   the engine's rejection of the patch cut before it when that fails first (the cut patch itself
   held to the contract); the four gate classes then assert the gates'
   priority (or main's rejection, when the input fails before the gate). An unclaimed difference
   fails; each class must claim one. A property over the same inputs, independent of zones: in
   every accepted patch each `@@` line is a hunk header whose body took exactly its counts, and
   the tail after each body (the lines that read as body) holds no `-`/`+` line and is not
   followed by `@@`. Path errors and changes' spelling are pinned at
   the tool and VFS level (`tools.test.ts`, `apply.test.ts`), the classes through the agent tool
   on a Memory VFS (`tools.test.ts`), the P2 guards, real `git format-patch` output and reference
   cases in `patch-no-lost-edit.test.ts`. Readable examples: `fixtures/patch-corpus.json`, 75
   rows. `git apply` is an oracle row by row (`patch-git.test.ts`), no general claim.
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
   - an edit after a line that ended a hunk's tail (rule 4) — `...` then `-h`/`+H`, a context
     line without its leading space, a tab-only line, then more body — is prose: lost with `ok`,
     as on main;
   - a second file's header dropped with nothing in its place: its hunk reads as the next hunk
     of the previous file (main the same) — two adjacent hunks of one file look identical;
   - git header lines with no `diff --git` line before them (a dropped diff line, or after a
     hunk's run) are prose: a rename, empty file or mode there is lost with `ok`, as on main;
   - a `diff --git` line's own paths are not compared with `---`/`+++`: a header-only change
     followed by prose and the `---`/`+++` pair of another file is read as that file's header and
     lost with `ok`, as on main; a git header naming no change (only `index`) and no `---` is
     skipped.
   Rejected since slice 1 where main applied what was asked, each true per input: a `-`/`+` line in
   a hunk's tail — a bullet, a `---` rule, a custom `-- ` signature; an unfenced patch followed by
   a blank line and a `- bullet`, also behind an indented note (accepted cost) — reads as a
   deletion or addition its counts did not take (rule 2); an `@@` line that is no valid hunk
   header, prose starting `@@` included (rule 1: main could not read it as a hunk); a git header
   contradicting the next `---`/`+++` pair (rule 3: main ignored the header, which says the diff
   does something else); any `copy` header in a git header (rule 3: main made no copy, or deleted
   the source); a git header naming a change with no `---`/`+++` pair before the next git diff
   header (`diff --git`, `diff --cc`, `diff --combined`), `@@` line or the end (rule 3: main lost
   the change the header names, with `ok` when another diff follows; a second `diff --git` before
   the pair — git reads the first header as header-only too); an edit-like line in a git header
   zone that ends at a pair (rule 3: main skipped it); a header line anywhere in the zone that
   contradicts the pair — the last `rename from` / `rename to`, or a `new file mode` / `deleted
   file mode` — e.g. `rename to q` after a blank line (rule 3: main ignored it). Rejected where
   main also failed to apply what was asked (a different result, not a regression): a hunk after a
   blank or prose line — main dropped it.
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
  twice in the patch`, and a plain edit where main renamed a file onto itself; since slice 1 —
  `malformed patch — line "<line>" after hunk <header> is outside its declared counts: fix
  the counts if it belongs to the hunk, or remove it`, `malformed patch — invalid hunk header
  "<line>"`, `malformed patch — hunk "<line>" has no file header (--- / +++) right before it;
  the hunks of one file follow one another directly`, `malformed patch — "<line>" is not a git
  header line`, `malformed patch — "<--- line>" contradicts "<header line>"`, `Not implemented:
  agent.apply_patch.rename` / `.empty-file` / `.mode` (a header-only diff alone was `no file
  diffs found`), `agent.apply_patch.copy` for any copy header. The `apply_patch` description is
  unchanged.
- The entry-graph proof sees static and literal dynamic imports; `import(variable)` it cannot.
