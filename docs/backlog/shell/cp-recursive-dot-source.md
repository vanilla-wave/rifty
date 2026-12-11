---
area: shell
status: draft
title: `cp -r src/. dist` into an existing `dist` copies the contents of `src`, as GNU cp does
created: 2026-12-09
why: "npm build scripts copy assets with `cp -r src/. dist`; when `dist` exists rifty copies the directory `src` itself into it (`dist/src/…`), exit 0 — a silent wrong tree"
sources: [docs/public/compat/shell.md]
code: [packages/shell/src/commands/cp.ts]
---

## Context

Found in cross-review of PR #729 (2026-12-09); exists in the terminal too.
Oracle, Node 24.16.0 `exec` (`/bin/sh` = dash, GNU coreutils cp), files
`src/a.txt`, `src/x/k`, `dist/old`:

```console
cp -r src/. dist && ls dist   → a.txt old x   (exit 0)
```

rifty (parity harness, `exec`, head 385e362df): `old src` (exit 0). The trailing `/.`
names the directory's contents; rifty takes `basename('src/.')` = `src` as the
target name. With no `dist`, both create `dist` holding `a.txt x`.

Same merge, empty destination (coreutils 9.4 copy.c reads `""` as `.`, measured live, bash 5.2.21,
`LC_ALL=C`): `cp -r d ""` → exit 0, d's contents merged into the cwd. rifty:
`NotImplementedError('shell.cp.empty-dest-directory')`, exit 1, tree untouched — declared cell
`cp -r d ""` in `packages/shell/tests/empty-operand-declared.test.ts`; the merge flips it.
