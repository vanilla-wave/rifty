---
area: runtime-js
status: draft
title: "`spawnSync` / `execFileSync` of a command that exists: a synchronous child with live stdio"
created: 2026-11-18
why: "A command that exists throws `NotImplementedError('child_process.spawnSync' / 'child_process.execFileSync')` on every host; pnpm's `verify-deps-before-run` runs pnpm through execa sync with `stdio: 'inherit'`, so `pnpm run` with that check on fails where Node runs it"
sources: [docs/adr/runtime-js/0595-child-process-commands-run-by-the-host-s-executor.md, docs/adr/runtime-js/0443-named-loud-builtin-members-for-linked-unsuppliable-edges.md, docs/public/compat/process.md]
code: [packages/runtime-js/src/builtins/child_process-spawn-sync.ts, packages/runtime-js/src/builtins/child_process-sync.ts, packages/runtime-js/src/ipc/handlers.ts]
---

## Context

PR #729 (ADR-0595) made the missing-command answer Node's: `spawnSync` returns
`{error: ENOENT, status: null, …, pid: 0}`, `execFileSync` throws it (parity
`child_process/missing-command-error`). A command that exists stays the named
refusal; the reason is in the compat row and here.

**Blocker.** COI: the `execSync` RPC carries only `node <script>` stdout back to a
caller blocked in `Atomics.wait`, argv split on whitespace (`handlers.ts`), no
`input`. A general sync child needs
- a live route from the dispatcher realm to the blocked caller's stdio (fd 1/2
  bytes while the caller cannot run its event loop), for `stdio: 'inherit'`;
- stdin pass-through from the caller's fd 0 to the child;
- the child's `status`/`signal`/`output` returned on unblock.

No-COI and the isolate host have no blocking channel to a child at all.

**Consumers.**
- pnpm `verify-deps-before-run`: execa sync `(process.execPath, [pnpm.mjs, 'install'], {stdio: 'inherit'})` (pnpm's `runPnpmCli`).
- esbuild-wasm: `execFileSync` with `input`.

Node v24.16.0: `spawnSync('node', ['show.js', 'two words'])` returns `status` 0
and stdout `["two words"]`.

## Question

Is a cross-realm live-stdio route for a blocked caller worth building (COI only),
or does pnpm's check stay off in rifty (`verify-deps-before-run=false`) with this
item as the ceiling? Decided with the user's npm/pnpm plans.

Owner: runtime-js. Trigger: a pnpm or execa-sync consumer hitting the refusal.
