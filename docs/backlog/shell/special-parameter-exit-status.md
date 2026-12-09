---
area: shell
status: draft
title: Shell special parameters (`$?`, `$1`, `$@` …) expand as sh expands them
created: 2026-10-16
why: "`echo EXIT=$?` and scripts using `$1` / `$@` refuse (`shell.special-parameter`) where POSIX sh expands them; before PR #729 they printed the literal text"
sources: [docs/backlog/npm-client/reference/esbuild-upstream-twin-refine-evidence-2026-10-16.md, docs/backlog/shell/parameter-expansion.md]
code: [packages/shell/src/tokenize.ts, packages/shell/src/shell.ts]
---

## Context

Mid-task discovery (2026-10-16, esbuild upstream-twin spike, COI terminal,
HEAD `9645c62bf`): `ls node_modules/esbuild-wasm; echo EXIT=$?` → last line
`EXIT=$?`. Host oracle: `sh -c 'false; echo EXIT=$?'` → `EXIT=1` (Darwin
25.6.0 `/bin/sh`). The shell tracks `lastExitCode` for `&&`/`||`
(`shell.ts:427-461`) but the tokenizer has no `$?` expansion.

Related, not duplicate: `shell/parameter-expansion` (`${VAR:-…}` forms that
throw loudly); `$?` is a special parameter that passes through silently.

Since PR #729 (`exec` / `shell: true` reach the shell) these refuse loudly:
`NotImplementedError('shell.special-parameter')` before the line runs, braced
forms too (`${?}`, `${10}`). Oracle, Node 24.16.0 `exec` (`/bin/sh` = dash),
2026-12-09:

```console
echo "[$?]" "[$1]" "[${?}]"   → [0] [] [0]
```

rifty (parity harness, `exec`, head 385e362df): exit 1, stderr
`sh: Not implemented: shell.special-parameter (`$?`: …)`, nothing printed.

## Question

Expand `$?` (and which other special parameters a claimed script uses — `$$`,
`$!`, `$#`, `$0`) or refuse unsupported special parameters loudly? Settled at
PICKUP against the scenarios the shell claims.
