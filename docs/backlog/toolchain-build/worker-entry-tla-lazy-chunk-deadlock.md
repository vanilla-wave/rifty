---
area: toolchain-build
status: draft
title: "Worker entry with top-level await + lazy chunk importing it: prod-only deadlock"
created: 2026-12-09
why: "a `kind:'url'` worker entry that runs its program in top-level await hangs any lazy `import()` whose chunk imports the entry chunk — only in the production bundle (dev serves one module graph)"
sources: [packages/workbench/src/workers/node-entry-bootstrap.ts, tests/e2e-prod/child-process-shell.spec.ts]
code: [packages/workbench/src/workers/dev-server-child-bootstrap.ts]
---

## Context

PR #729 (2026-12-09): in the prod build `exec` in a COI node entry never called back.
`node-entry-bootstrap.ts` ran the program in its own top-level await; the lazy shell
chunk statically imports the bootstrap chunk's shared code, so its `import()` waited
for the entry module — the program. Fixed for that entry only (program moved to
`node-entry-main.ts`, no TLA); guarded only by `tests/e2e-prod/child-process-shell.spec.ts`.

Same shape still latent (cross-review of the fix, read from `apps/playground/dist`):
`dev-server-child-bootstrap.ts:147` `await bootstrapDevServerChild()` at module top;
lazy chunk `esbuild-runtime-*.js` statically imports from `dev-server-child-bootstrap-*.js`.
Not reached today: COI admission throws `runtime-adapter.esbuild.coi` before that
`import()`. Any future lazy import there hangs in prod only, green in dev.

## Question

Kill the class or record it per entry? Options seen: one trampoline shape for every
`kind:'url'` entry (entry = `await import(main)` only), or a build check that no chunk
statically imports a chunk whose module has top-level await. Settled at pickup with a
prod-bundle red for the dev-server child first.
