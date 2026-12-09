---
area: shell
status: draft
title: POSIX shell builtins (`exit`, `test`/`[`, `export`, `.` …) run as sh runs them
created: 2026-12-09
why: "npm scripts branch with `[ -f x ] && a || b`, `test -d dist || mkdir dist`, end with `exit 1`, set env with `export`; rifty refuses the whole line (`NotImplementedError('shell.builtin')`, sh exits 1) where dash runs it"
sources: [docs/public/compat/shell.md, docs/backlog/shell/shell-state-environment-profile.md, docs/backlog/shell/shell-script-support-surface.md]
code: [packages/shell/src/tokenize.ts, packages/shell/src/command-names.ts]
---

## Context

Since PR #729 a missing builtin as a command name refuses the line before it
runs (was: `command not found`, 127, so `[ … ] || b` silently took the wrong
branch). Oracle, Node 24.16.0 `exec` (`/bin/sh` = dash), cwd holding `s.sh`:

```console
exit 3                                          → exit 3
export A=1; node -e "console.log(process.env.A)" → 1
test -f s.sh && echo yes                        → yes
[ -f nope ] || echo no                          → no
```

rifty (parity harness, `exec`, head 385e362df): each exits 1, stderr
`sh: Not implemented: shell.builtin (`<name>`: POSIX shell builtins … are not implemented …)`,
nothing runs. The list: `MISSING_BUILTIN_NAMES` in `command-names.ts`.
`export`/`unset` semantics are also owned by `shell/shell-state-environment-profile`
(env model); this item is the builtin set as a whole.

## Question

Which builtins first, by frequency in real `package.json` scripts (`[`/`test`,
`exit`, `export`, `.`, `set -e` …), and which stay named refusals?
