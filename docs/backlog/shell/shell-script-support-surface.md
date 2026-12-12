---
area: shell
status: draft
title: Explicit shell-script support surface
created: 2026-06-25
why: Backlog tracks shell primitives, but not the user-facing script workflows: `sh -c`, executable `.sh`, shebang shell scripts, and npm package scripts that are shell programs.
user_story: As a developer running package scripts in rifty, I want supported shell scripts to run faithfully and unsupported shell grammar to fail loudly, rather than a partial parser silently accepting script text it cannot execute like real shell.
sources: [Q-2026-06-25-shell-research, ADR-0146, ADR-0148, docs/public/compat/package-tooling.md, docs/backlog/shell/parameter-expansion.md]
code: [packages/shell/src/builtins.ts, packages/shell/src/tokenize.ts, apps/playground/src/workers/real-vite-bootstrap.ts, apps/playground/src/glue/npm-shell-command.ts]
---

## Context

The project already tracks primitives such as pipes, input redirects, parameter
expansion, and command substitution. Users encounter a higher-level workflow,
though: package scripts and `.sh` files. Those must not get silent partial shell
semantics.

The first useful version may be staged and narrow: run npm script command lines
through the rifty shell where the grammar is supported; loudly reject unsupported
script grammar with stable `NotImplementedError('shell.script.*')` names and
compat rows. A future real WASI shell or other implementation would need a
separate decision.

Finding, PR #729 cross-review (2026-12-09). Oracle, Node 24.16.0 `exec`
(`/bin/sh` = dash), `s.sh` = `#!/bin/sh` + `echo "hi $1"`:

```console
sh s.sh world   → hi world   (exit 0)
./s.sh world    → hi world   (exit 0)
```

rifty (parity harness, `exec`, head 385e362df): `sh s.sh world` → exit 1, stderr
`sh: Not implemented: child_process.sh.invocation (… 'sh -c <line>' only (no options, script files or positional parameters))`;
`./s.sh` → `NotImplementedError('shell.script-file')`. Both need positional
parameters (`$1`, `$@`: `shell/special-parameter-exit-status`).

pnpm 11.5.2, Linux, `esbuild@0.28.2`, scripts ignored (2026-12-12).
`node_modules/.bin/esbuild` is a regular `#!/bin/sh` cmd-shim. Its
`exec node "$basedir/../.pnpm/esbuild@0.28.2/node_modules/esbuild/bin/esbuild" "$@"`
branch forwards to Node. Passing the real shim to `runNodeEntry({bin:true,...})`
on MemoryFsSync gives `NotImplementedError('runtime-js.bin-launcher')` before
resolution. Running the Node target directly reaches the twin hook.
Cover the launcher, including argument forwarding, apart from that target.

## Options or Next

1. Define the supported shell-script entry surfaces: `sh -c`, executable `.sh`,
   shebang shell scripts, and npm script command strings.
2. Decide which surfaces are in scope for the next milestone and which stay loud
   gaps.
3. Route supported npm script commands through the shell resolver without
   claiming full POSIX shell semantics.
4. Add fixtures for supported grammar and loud rejection tests for unsupported
   grammar.
5. If considering a real shell implementation dependency or WASI applet, run the
   decision workflow before adding it.

## Reversibility

Potentially IRREVERSIBLE if public script execution semantics are exposed.
Unsupported script surfaces should remain loud until the chosen behaviour is
tested and documented.
