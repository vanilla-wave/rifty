# ADR 0592: Vite 8 default moves to 8.4.1; saved playground projects stay on 8.0.16, durable embedder projects mismatch

Status: Accepted
Date: 2026-12

> TL;DR: `DEFAULT_VITE8_VERSION` is 8.4.1 (rolldown WASI binding 1.3.4); the Vite 8 snapshot is
> rebaked from it. Saved Vite 8 playground projects keep opening on 8.0.16 until Reset (which discards
> their edits); durable Workbench Vite projects that name no version no longer match their definition.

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

Premise corrected in review (2026-12-09): saved Vite 8 *playground* projects do not fail to open. A
saved snapshot project is matched by kind/id/template/port only (ADR-0394 §2), so it opens as saved, edits
kept, on its 8.0.16 tree (park panic included), with no notice; only Reset moves it to 8.4.1, discarding
edits. A Vite 8 scratch from before the move (edited or not) stays on 8.0.16 too and cannot be saved:
Save compares it with the new starter's baseline (snapshot id, dependencies) and fails with
`ProjectDefinitionMismatchError` (its message says the starter changed, the scratch and its edits stay and keep working, and Reset discards them). Durable Workbench `projects.vite()`
projects naming no version do meet the mismatch on open. The manager took the corrected fact to the
user; no notice or migration here.

## Decision

1. `DEFAULT_VITE8_VERSION` = 8.4.1 (playground policy and shadow-registry defaults). ADR-0336's
   runtime override stays keyed on exact 8.0.16, where it is proven; 8.4.1 carries none.
2. The vite8 snapshot is rebaked: replayed pins keep the tier they were baked in (the one their
   recorded shadow recipes carry), a template whose manifest changed resolves afresh in the owner's
   tier (COI) — 8.4.1's `lightningcss ^1.33.0` has no no-COI admission. The typescript and vite snapshot ids are unchanged (replay byte-equal).
   The 8.4.1 pins equal `tests/registry-locks/bu-vite-8.4.1` (fsevents aside).
3. No migration and no notice. Where the mismatch is raised (embedders' open, a scratch's Save) its
   message says what happened and what resetting or deleting costs. Keeping 8.0.16 = declaring it.

## Consequences

- (+) The product default builds on binding 1.3.4: no park panic. The gate still builds 1.0.3 in two
  e2e rows of other scenarios (`npm-lock-replay` #254, `vitest-run`), moved in a follow-up.
- (−) Saved Vite 8 playground projects stay on 8.0.16 (park panic) silently; Reset moves them to 8.4.1
  and loses their edits; a pre-move Vite 8 scratch cannot be saved (mismatch). Durable
  `projects.vite({files})` projects without a version do not open (mismatch) until deleted
  (`deleteProject`), losing their files. A playground user can keep a copy before Reset: Export /
  Download workspace archive of the stopped project.
- (−) A project naming no Vite with a lock pinning 8.0.16 installs 8.4.1 and rewrites the lock, as
  npm does with the declared manifest.
- (=) 8.0.16 stays declared (compat `vite-command.md`); the gate builds it only in the two e2e rows above.
- (=) Keeping a durable implicit-default project: `viteVersion: '8.0.16'` plus the generated
  `/vite.config.js` (an explicit version generates none) give its earlier definition byte for byte.
