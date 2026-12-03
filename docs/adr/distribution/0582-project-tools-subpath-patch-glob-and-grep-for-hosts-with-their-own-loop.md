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
   tools format them; model text unchanged except the `glob` description (below).
2. Failures a caller can provoke are `ProjectToolError` with a stable `code` (`patch-*`,
   `path-missing`, `path-outside-root`, `path-invalid`, `not-a-file`, `not-a-directory`,
   `glob-pattern-invalid`, `grep-pattern-invalid`), `path`, `hunk`, `cause`. Host errors pass
   through; a binary patch stays `NotImplementedError('agent.apply_patch.binary')`.
3. Patch semantics authority: `git apply` (no flags), differential `patch-git.test.ts`. File diffs
   apply in order against earlier results, one write per path; rename onto an existing file,
   a hunk with no lines, a diff of a deleted file reject before any write. Declared divergence:
   an invalid `@@` line after a valid hunk rejects (git drops it as trailing garbage — a model's
   hunk would vanish silently). Context-free hunk anchoring keeps ADR-0424's unique-match rule.
4. `applyPatch` failure after writes began: `{ ok: false, applied, path, written, error }`;
   `written` = `'no'` when rifty refused (file changed since validation) or the host says
   `mutationOutcome: null`, `'yes'`/`'unknown'` from `mutationOutcome` (Workbench's
   `ProjectFileOperationError`), `'unknown'` when the host does not say.
5. Glob: `minimatch@11.0.3` with Node's `matchesGlob` options (`nonegate`, `nocomment`,
   `windowsPathsNoEscape`, `optimizationLevel: 2`) plus `dot: true`; case-sensitive. Authority:
   Node 24.16 `path.posix.matchesGlob`, differential `glob.test.ts`. Dot names keep matching (pre-
   #521 behavior). Narrowed as Node does: `a**b` stays in one segment, `\` is a separator, names
   spelled in glob syntax match only escaped (`[[]slug[]]`). The `glob` tool description says so.
6. `AgentFiles.read` rejects a non-text file (NUL byte, invalid UTF-8) with `NonTextFileError`;
   `grep` skips exactly those. In-repo hosts use `decodeText`; tool text renders the decoder's
   error as before.
7. Caps: walks stop at 2000 entries, grep at 500 matches; `capped` only when something was left
   out (`'matches'` wins when both bounds apply).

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
- Brace expansion runs synchronously and is cut at 100000 alternatives, as in Node.
