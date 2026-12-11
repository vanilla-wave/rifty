# ADR 0602: Admit Workbench child processes without install stamp

Status: Accepted
Date: 2026-12

> TL;DR: One child-admission rule for saved and non-saved COI Workbench projects — never refuse `node`/`.bin`/`execSync` for how `node_modules` arrived, keep package-FIFO serialization, and attach legacy shadow `runtimeBindings` only when a trusted install claim and a validated traced lockfile both exist.

## Context

`FifoPackageAcquisitionAuthority` (`packages/workbench/src/workers/package-acquisition-authority.ts`) previously enforced two child-admission rules:

1. **Saved projects (ADR-0415):** admitted children across all nine stamp/lock fault states, reading `package-lock.json` directly for shadow bindings.
2. **Non-saved projects (ADR-0309 readiness gate):** refused `reserveChildAdmission` with `package tree readiness is not trusted/published for <root>` whenever `node_modules` appeared without a matching `npm-client` install stamp, `package.json` drifted outside coordinated edits, or a script launched from outside a known project root (such as `/tmp`).

Real Node runs scripts and `.bin` executables over whatever tree exists on disk. Blocking child launch on `npm-client`'s install stamp prevented COI Workbench from running `node`, `.bin`, `execSync`, or `npm run` over trees written by real `npm`/`pnpm`, unpacked tarballs, or guest scripts under `/tmp`.

Audit of the readiness gate showed it guarded only two user-visible invariants (no third):
- **FIFO serialization** between child launches and owner-driven `npm-client` installs, resets, snapshot applies, guarded mutations, and Saves.
- **Integrity of legacy shadow `runtimeBindings`** computed from a shadow-traced `package-lock.json`.

## Decision

1. **Unconditional child admission (one rule for saved and non-saved projects):** `reserveChildAdmission` never refuses a launch because of install-stamp state (absent, pending, mismatched, foreign), guest-edited or missing `package.json`, stale/malformed/missing `package-lock.json`, failed/revoked install, or an entry/cwd outside a known project root (`/tmp`). Delete the second readiness-refusal rule (`kind: 'empty'`, `attestEmptyPackageTree`, `known.saved` split, and readiness refusal throws); keep absolute-path validation on `root`.
2. **Retain FIFO serialization:** Child admission still enters the owner package FIFO behind active owner-driven installs, resets, snapshot applies, guarded mutations, and Saves, and still holds the FIFO until `commit()`, `abortBeforeSpawn()`, or confirmed physical child exit (`abortAfterChildSettlement`).
3. **Strict trust gate for shadow `runtimeBindings`:** Shadow `runtimeBindings` attach only when BOTH a trusted install claim (`InstallStampAuthority.check` returning `trusted` with matching `slug` and `installArtifactIdentity`) AND a validated shadow-traced lockfile exist for a root in the lookup path's ancestry. Every other root — including a saved or unstamped tree carrying a lockfile that looks shadow-traced without a trusted stamp — admits with `runtimeBindings: []`.
4. **Install stamp keeps its boot/open role:** `.rifty-install-stamp.json` continues to govern Workbench open/boot reinstall and snapshot-skip decisions (`#trustedProvenance`, `#firstMaterializationDecision`, `#ensure`) unchanged.

## Consequences

- (+) COI Workbench matches Node: `node`, `.bin`, `execSync`, and `npm run` execute over externally written `node_modules` (including real `npm`/`pnpm` trees and `/tmp`), across page reloads and concurrent launches.
- (+) Closes a binding-integrity gap on saved projects where an untrusted/forged traced lockfile could previously be read without verifying the install claim.
- (+) Removes ~70 lines of duplicate readiness/empty-tree attestation state from `package-acquisition-authority.ts` (one rule, smaller authority).
- (−) Invalid or missing dependencies in an unstamped/drifted tree surface at guest `require()`/execution time (as in Node) rather than at Workbench child-admission time.
- Scope: COI Workbench admission only; no-COI SDK admission is unchanged.
