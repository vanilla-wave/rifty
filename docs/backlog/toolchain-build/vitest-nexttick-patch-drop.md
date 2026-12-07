---
area: toolchain-build
status: draft
title: Drop patches/vitest@3.2.7.patch when Vitest is bumped to ≥ 5.0.2, which ships the same fix
created: 2026-12-07
why: the repo's first pnpm patch (dev tool, not a guest-package adaptation) backports Vitest 5.0.2's withSafeTimers fix; it holds only for 3.2.7 and must not outlive the bump
epic: ci-throughput-5x
sources: [docs/process/traps.md, PR #647]
code: [patches/vitest@3.2.7.patch, pnpm-workspace.yaml, tools/ci/vitest-loop-gap.test.ts]
---

## Context

- Trap `vitest-process-stand-in-nexttick`: Vitest ≤ 5.0.1 restores `process.nextTick` a tick
  after a worker RPC call onto whatever `globalThis.process` is then; a test swapping in a guest
  `process` leaks nextTick across (#647 run 47906797846: 917 156 IPC `TypeError`s). Bisect
  (#647): 4.x–5.0.1 bug, 5.0.2 fixed (`const globalProcess = globalThis.process` at load).
- #647 backports that code as `patches/vitest@3.2.7.patch` (`patchedDependencies`, exact
  version). Oracle: `tools/ci/vitest-loop-gap.test.ts` «a Vitest RPC call across a swap of
  globalThis.process» — red unpatched (both directions), red on a restore-onto-the-saved-object
  variant (the guest is written for a tick).
- Kill condition: drop the patch and its `patchedDependencies` key when Vitest ships the fix —
  bump to ≥ 5.0.2; the oracle rows stay and must be green unpatched. A bump that no longer applies
  the patch fails install — re-derive or drop, never silence. pnpm 11.5.2, probed on a scratch
  copy (#647):
  - manifest bumped, lockfile frozen → `ERR_PNPM_OUTDATED_LOCKFILE Cannot install with
    "frozen-lockfile" because pnpm-lock.yaml is not up to date`;
  - lockfile updated, key left at 3.2.7 → `ERR_PNPM_UNUSED_PATCH The following patches were not
    used: vitest@3.2.7`;
  - key moved to a version whose chunk differs (5.1.2) → `ERR_PNPM_PATCH_FAILED Could not apply
    patch …`; 3.2.4 and 3.2.6 apply cleanly.
