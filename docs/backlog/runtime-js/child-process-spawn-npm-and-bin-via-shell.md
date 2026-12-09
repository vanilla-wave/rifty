---
area: runtime-js
status: draft
title: "`child_process.spawn('npm' | 'npx')` and `sh -c 'npm …'` run npm as the terminal does instead of ENOENT"
created: 2026-09-27
why: guest code that spawns `npm`, `npx` or an installed bin gets `spawn npm ENOENT` (exit 127) although the rifty shell can run exactly those commands; only native binaries are a browser ceiling
sources: [docs/backlog/distribution/reference/no-coi-agent-host-kit-evidence.md]
code: [packages/runtime-js/src/builtins/child_process.ts, packages/runtime-js/src/builtins/child_process-ceiling.test.ts]
---

## Context

PR #729 delivered the bin half: a command is found on the env's `PATH` as
`execvp` finds it and run by its `#!` line (`node_modules/.bin/*` on `PATH`,
`sh -c` / `exec` / `shell: true` through the rifty shell, `process.execPath`);
parity `child_process/script-runner-path-bin`, `child_process/command-identity`.
Left: `npm`/`npx` — the terminal's builtins, on no `PATH`: `spawn('npm')` is
ENOENT, `sh -c 'npm …'` 127 (compat process.md «sh -c» row). Decided with the
user's shadow-registry and npm/pnpm plans.

Earlier context (2026-09-27):

Finding (fidelity audit row 11). `child_process.ts:323-325,461-466` maps
every non-`node` command to `spawn <cmd> ENOENT`; `child_process-ceiling.
test.ts` pins it as a ceiling. For `git`, `sh`, native binaries that is
honest. For `npm`, `npx` and `node_modules/.bin/*` scripts the rifty shell
already resolves and runs them (`packages/shell`), so the ENOENT is an
invented gap: Node programs and test runners that `spawn('npm', ['run', …])`
or `execSync('vite build')` fail where Node succeeds. Oracle: real Node 24
resolving the same commands via PATH. Outside the no-COI agent host kit.

## Out of scope

- Native binaries, `sh -c` with shell syntax beyond the rifty shell's grammar (loud).

## Question

- 2026-10-20 — file-stdout sweep also hit `spawn(process.execPath, ['child.cjs'])`:
  Node 24.16.0 wrote `payload`; Chromium produced an empty file. Initial probe
  omitted the child's exit assertion, so its exact refusal remains unproven.
  `process.execPath` is `/usr/local/bin/rifty`; the Worker selector accepts only
  `node`. Reproduce with a materialized child writing `payload`, capture
  error/close/output before selecting a repair. `spawn('node', …)` passes the
  actual inherited-fd carrier (`tests/browser-unit/file-stdout.spec.ts`).
  Owner: runtime-js; trigger: this item's pickup. Same command-selection
  boundary; outside esbuild-upstream-twin's observed stock entry paths.
