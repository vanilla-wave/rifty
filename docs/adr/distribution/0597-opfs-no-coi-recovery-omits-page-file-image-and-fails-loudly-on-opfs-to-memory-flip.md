# ADR 0597: OPFS no-COI recovery omits page file image and fails loudly on OPFS-to-memory flip

Status: Accepted
Date: 2026-12-10

> TL;DR: OPFS-backed no-COI Workers skip walking/transferring the VFS file image
> to the host on install and command settlement; same-OPFS restarts reopen the
> durable tree, memory→OPFS restores keep the memory image, and OPFS→memory
> restarts fail loudly instead of silently losing the tree.

## Context

Under ADR-0377 Decision 2, every settled no-COI install or project command
walked the Worker VFS, copied all file bytes into `activationState`, and
retained a full duplicate tree in the host page (plus patching it on every
acknowledged `fs`/`projectFs` write). Same-OPFS restarts never sent those bytes
back — they sent `files: []` and reopened the durable OPFS replica.

Measured cost on Chromium 148:
- 16,836-file / 79 MB React/Vite tree (PR 384 evidence,
  `docs/backlog/distribution/reference/pr-384-no-coi-resource-prototype-evidence.md`):
  `echo` took 968 ms → 0.8 ms; post-build backing storage dropped 179 → 103 MiB;
  post-dispose with retained sandbox handle dropped 83 → 7 MiB.
- Verified end-to-end on real Chromium 148 in `tests/no-coi/no-coi-dev-hmr.spec.ts`
  (`OPFS install and same-OPFS restart omit page tree recovery copies`: 0 page
  bytes copied on OPFS install, edit, and same-OPFS restart).

User decision (2026-10-26, captured in retired backlog item
`distribution/no-coi-command-snapshot-transfer`): drop the OPFS page file image
and fail loudly on OPFS→memory backend flip (`"recovery requires OPFS;
re-install"`, exit/error event visible to the SDK).

Mechanism sweep:
- Existing `ToolchainActivationState` (`cwd`, `bindings`, `vfsBackend`, `files`)
  and `host.restoreToolchainState` remain the sole recovery owners. No new
  journal, cache, or incremental diff mechanism is added.

Candidates:
1. Omit `files` on OPFS (`files: []`), skip `applyRecoveryFsOperation` for OPFS
   state, release retained activation/resident handles on `dispose()`, and fail
   loudly on OPFS→memory flip. Chosen: smallest honest change; eliminates O(tree)
   per-command latency and host memory duplication without hiding data loss.
2. Keep the OPFS page image solely for OPFS→memory fallback. Rejected by user
   (forfeits the memory and per-command latency win).
3. Track incremental touched paths per command. Rejected: adds a second
   coordination mechanism without a forcing constraint.

## Decision

1. **Supersedes ADR-0377 Decision 2 for the OPFS→memory direction only.**
   - When `runtimeBackend === 'opfs'`, `activationSnapshot()` skips
     `snapshotFiles()` and emits `files: []` (metadata `cwd`, `bindings`,
     `vfsBackend: 'opfs'` still travel).
   - Host `applyRecoveryFsOperation()` is a no-op when `state.vfsBackend ===
     'opfs'`.
   - `memory → memory` and `memory → opfs` restores keep the memory file image
     and restore those bytes unchanged. Once restored onto `opfs`, the host
     drops `files` from its retained OPFS activation state.
2. **Loud failure on OPFS→memory flip.**
   - If `restoreToolchainState(state)` receives `state.vfsBackend === 'opfs'` on
     a replacement Worker that booted with `vfsBackend === 'memory'`, the host
     terminates the replacement Worker, emits `{ type: 'exit', reason: 'error' }`
     on `runtime.on`, and rejects with an `Error` whose `name` is
     `'SandboxRecoveryUnavailableError'` (`code: 'ERR_OPFS_RECOVERY_UNAVAILABLE'`,
     message: `'OPFS recovery requires OPFS; re-install in a new sandbox or retry restart once OPFS is available'`).
   - Defense in depth: the Worker `restoreActivation()` handler also throws the
     same error if ever asked to restore OPFS state onto a memory backend.
   - Applies to all replacement entry points (`restart()`, `stopResident()`, and
     Stop-triggered replacement in `sandbox-project.ts`, which surfaces the error
     on `outcome.error` alongside `worker: 'terminated'`).
   - Post-failure sandbox state: the replacement Worker is terminated (so
     `fs.*`/`toolchain.*` reject while terminated), no dangling child bridge is
     kept, `sandbox.vfs` retains the last live backend, and `activation` stays
     intact so callers recover either by retrying `restart()` once OPFS is
     available again or by calling `dispose()` and creating a new sandbox to
     re-install or apply a snapshot.
3. **Dispose release.** `sandbox.dispose()` clears host references to the
   current Worker controller, `initialWorker`, `detachCurrent`, `activation`,
   and `residentRequest` so a retained disposed `ToolchainSandbox` handle
   cannot pin activation state or controller closures.

## Consequences

- Per-command settlement on OPFS is O(1) instead of O(installed tree size), and
  the host page no longer duplicates the OPFS tree in memory.
- Under `storage.persistence: 'preferred'`, an OPFS→memory fallback during
  `restart()`, `stopResident()`, or Stop-triggered replacement fails loudly
  instead of recovering from a page copy; callers either retry `restart()` once
  OPFS is available or dispose and create a new sandbox to re-install / restore
  from a snapshot.
- Memory-only sandboxes (`persistence: 'ephemeral'` or initial memory fallback)
  retain full page-side recovery images unchanged.
