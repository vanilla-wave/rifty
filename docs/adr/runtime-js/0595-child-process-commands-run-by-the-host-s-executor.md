# ADR 0595: child_process commands run by the host's executor

Status: Proposed
Date: 2026-12

> TL;DR: runtime-js owns a per-realm seam, `installChildCommandExecutor`; a host installs the shell's
> executor (`@riftydev/shell/child-commands`), which finds a non-`node` command as `execvp` does,
> runs `sh` as the rifty shell and a file by its `#!` line. No executor → every non-`node` command is
> Node's ENOENT.

## Context

`child_process` started only `node`. Any other command fell to a same-realm script runner: exit 127 and
a `spawn <cmd> ENOENT` stderr line, no `'error'` (execa hung; `@npmcli/promise-spawn`-style callers
branch on `error.code`). Script runners (npm, pnpm) start `sh -c '<script>'` with `.bin` dirs on `PATH`;
`exec`/`shell: true` are `/bin/sh -c` in Node. runtime-js cannot import the shell (layers).

## Decision

1. **Seam.** `installChildCommandExecutor(executor | null)` stores the executor in a
   `Symbol.for('rifty.runtime-js.child-command-executor.v1')` slot (one per realm, every bundle copy
   reads it). `lookup(file, args, {cwd, env})` is synchronous and returns a program, `ENOENT`/`EACCES`,
   or a named refusal. Types are structural; the shell does not import runtime-js.
2. **Executor** (`packages/shell/src/child-commands.ts`). `execvp`: a name with `/` as is; a bare name over
   the env's `PATH`, `/bin:/usr/bin` when unset; a directory is remembered as EACCES and the search goes on.
   `/bin/sh`, `/usr/bin/sh` are the rifty shell, `sh -c <line>` only. A file runs by its `#!` line through
   `executable-file.ts`, which the typed shell uses too, so a typed name and `spawn` cannot disagree on what
   a file is. The typed shell also searches `PATH`, before its upward `node_modules/.bin`.
3. **Process shape.** A found program is a kernel same-realm process in the caller's realm, child of the
   caller. Its own children (`node`, the runtime's `ps`/`kill`) start through `io.spawn` under its pid, on
   the tier's normal `node` route, so killing `sh` ends its tree.
4. **Hosts.** Workbench node-entry bootstrap (COI guest Workers), the no-COI toolchain Worker (owner and
   child), the parity harness. The `Shell` loads on the first `sh` (`import('./shell.ts')`); its lifecycle
   error class moved out so a static use does not pull it eagerly. Measured (vite, es, minified): node
   Worker eager 1,387,449 → 1,396,458 B; no-COI toolchain Worker 1,576,613 → 1,584,461 B; the shell chunk
   (~595 KB, with git) loads on first use.
5. **Node argv.** One classifier (`runtime-js/src/node-cli-invocation.ts`) for the terminal and `spawn`.
6. **Sync forms.** A missing command is Node's `spawnSync`/`execFileSync` result everywhere; an existing
   one is a named refusal: a general sync child needs its output delivered live to the blocked caller's
   stdio (`stdio: 'inherit'`), a cross-realm route not built.

## Consequences

- `sh -c`, `exec`, `shell: true`, `PATH` bins, `#!` files run; a missing command is Node's error and every
  stdio pipe ends then closes (execa 5 settles).
- Declared, not Node: no executable bit; any absolute `…/node` is node; `sh` has no positional parameters
  (script files refused); `bash` is ENOENT; the terminal's builtin `npm` is not on `PATH`; stdin through
  `sh` is never a TTY; sync forms of an existing command refused (compat process.md).
- Isolate guest: `child_process` stays a whole-module ceiling (ADR-0557).
