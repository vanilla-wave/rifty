# ADR 0592: Vite 8 default moves to 8.4.1; saved Vite 8 projects need Reset

Status: Accepted
Date: 2026-12

> TL;DR: `DEFAULT_VITE8_VERSION` is 8.4.1 (rolldown WASI binding 1.3.4); the Vite 8 snapshot is
> rebaked from it. Saved Vite 8 projects (and durable Workbench Vite projects that name no version)
> no longer match their definition and must be Reset, losing their edits — the user's decision.

## Context

Binding 1.0.3 (Vite 8.0.16, the default since ADR-0336) links parking_lot_core 0.9.12, whose wasm
parker panics: about 1 in 45 CI builds (`backlog/playground/vite-build-rolldown-wasi-hang`, #565).
1.3.4 (Vite 8.4.1) does not; the realm it kept at exit is fixed (ADR-0548 Correction 2026-12-09).

A project's definition identity holds its normalized manifest and the template's snapshot id
(ADR-0278). Moving the default changes both, so a project saved under 8.0.16 meets
`ProjectDefinitionMismatchError` on open, and Reset (`catalog.reset`) replaces its tree with the
new seed. Options put to the user: A — move the default, saved projects need Reset and lose edits;
B — move it for new projects only (needs a migration, a design of its own); C — keep 8.0.16.

User, 2026-12-09, on «A — switch the default. Saved Vite 8 projects need a Reset and lose their
edits; the changelog says so loudly»: «давай так».

## Decision

1. `DEFAULT_VITE8_VERSION` = 8.4.1 (playground policy and shadow-registry defaults). ADR-0336's
   runtime override stays keyed on exact 8.0.16, where it is proven; 8.4.1 carries none.
2. The vite8 snapshot is rebaked: replayed pins keep the tier they were baked in, a template whose
   manifest changed resolves afresh in the owner's tier (COI) — 8.4.1's `lightningcss ^1.33.0` has no
   no-COI admission. The typescript and vite snapshot ids are unchanged (replay byte-equal).
   The 8.4.1 pins equal `tests/registry-locks/bu-vite-8.4.1` (fsevents aside).
3. No migration: the mismatch error says what happened and what Reset or deleting costs.
   Keeping 8.0.16 = declaring it.

## Consequences

- (+) The product default and every gate row build on binding 1.3.4: no park panic.
- (−) Saved Vite 8 projects and durable `projects.vite({files})` projects without a version lose
  their edits on Reset; Export archive is not available yet to keep them.
- (−) A project naming no Vite with a lock pinning 8.0.16 installs 8.4.1 and rewrites the lock, as
  npm does with the declared manifest.
- (=) 8.0.16 is no longer built in the gate; it stays declared (compat `vite-command.md`).
