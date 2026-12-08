---
area: npm-client
status: draft
title: no-COI installs an npm lock's esbuild / lightningcss pin as the fixed twin version (0.28.0 / 1.32.0)
created: 2026-12-08
why: the no-COI recipes substitute one twin version, so an npm lock pinning another version in range installs a different version than npm does — a "needs exact X@V" ceiling (AGENTS.md §Fidelity), and the opposite of ADR-0543's "never silently replace the pin with 0.28.0"
user_story: As a developer opening a Vite 7 project with its npm lock in a no-COI browser, I want `npm install` to give me the esbuild my lock pins, but today it installs 0.28.0 instead of the 0.28.2 npm wrote
sources: [docs/public/compat/esbuild-js-api.md, docs/public/compat/lightningcss.md, docs/adr/npm-client/0543-resolve-coi-esbuild-ranges-to-unmodified-upstream-node-twins.md, docs/adr/npm-client/0361-lock-replay-admits-the-attested-recipe-pin-request-admission-unchanged.md, packages/npm-client/src/installer-npm-lock-trigger-pin.contract.test.ts]
code: [packages/npm-client/src/installer-sources.ts, tools/shadow-registry/src/internal/catalog-source.ts]
---

## Context

Probe 2026-12-08 (rifty c64ac87a0, npm 11.17.0, Node v24.16.0):
- npm lock with root `esbuild ^0.28.0`; npm pins 0.28.2.
- `install({ runtimeTier: 'no-coi' })` installs esbuild and esbuild-wasm **0.28.0**.
- It prints `npm: esbuild@^0.28.0 → esbuild-wasm@0.28.0 (substituted from shadow registry, ADR-0051)` and exits 0.
- The lock it writes pins 0.28.0.

lightningcss does the same on no-COI: in `tests/registry-locks/nocoi-vite8`, npm pinned 1.33.0 and the replay installed 1.32.0 (c8a452f3e → 6257edd37). Until the lightningcss COI range recipe (`rifty.shadow-substitution.lightningcss.wasm.v1`, 2026-12-08), COI did the same, because the only recipe was tierless: `bu-vite8` and `e2e-vitest-4.1.11` went from 1.33.0 to 1.32.0 in the same commits. `e2e-vitest-4.1.11` keeps that recorded 1.32.0 pin, which the COI range recipe now replays (`bu-vite8` was retired the same day, #671).

The two kinds of lock are treated differently. A rifty-written COI lock pinning esbuild 0.28.2 is refused by name in no-COI (`installer-esbuild-upstream.test.ts`, "a COI lock pinning 0.28.2 cannot silently run as 0.28.0 without COI"). An npm-written lock with the same pin is replaced as described above.

Reach, measured with `npm view` on 2026-12-08: every fresh npm lock for the current starters pins a different version.
- Vite 7.3.6/7.3.8: `esbuild ^0.27.0 || ^0.28.0` → 0.28.2.
- Vite 8.0.16: `lightningcss ^1.32.0` → 1.33.0.

No gate row compares a build under the replaced version with one at the pinned version.

The COI range recipes acquire the twin at the lock's own trigger pin (`installer-npm-lock-trigger-pin.contract.test.ts`, ADR-0361 Correction 2026-12-08). The no-COI rows in that file record this ceiling.

Kill condition: no-COI serves the pinned version. That needs a no-COI requested-range recipe running the upstream twin through SW children (ADR-0539) at the lock's version, with its own evidence set. ADR-0543 keeps no-COI exact (exact admission plus the pinned build-byte proof). No runtime blocker is measured.

## Question

Which no-COI behaviour does the user want for a lock pin the fixed twin cannot serve?

- (a) Keep installing the fixed version as a declared ceiling (compat ⚠️), and narrow ADR-0543's clause to rifty-traced COI pins.
- (b) Refuse by name, as ADR-0543 reads. No-COI npm locks that install today would stop installing.
- (c) A no-COI range recipe (the kill condition above).

Owner: user (asked by the manager 2026-12-07).
