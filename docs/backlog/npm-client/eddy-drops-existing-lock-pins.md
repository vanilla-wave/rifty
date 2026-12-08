---
area: npm-client
status: draft
title: with an Eddy resolver, a lock with one uncovered edge is replaced by a fresh bundle, dropping its still-valid pins
created: 2026-12-08
why: npm install keeps a lock's satisfied pins and resolves only new or drifted edges; Eddy re-resolves the whole tree, so a fast-path install can silently move pinned versions (AGENTS.md §Fidelity)
user_story: As a developer with a package-lock.json who edits package.json to add one dependency and runs bare `npm install` with fast mode on, I want my other pins kept, but today every package takes the resolver's fresh pick
epic: fast-install-resolver
sources: [docs/adr/npm-client/0182-eddy-opt-in-fast-install-resolver.md, docs/adr/npm-client/0361-lock-replay-admits-the-attested-recipe-pin-request-admission-unchanged.md, packages/npm-client/src/installer-npm-lock-trigger-pin.contract.test.ts]
code: [packages/npm-client/src/eddy-fast-path.ts, packages/npm-client/src/eddy-request.ts, packages/npm-client/src/installer.ts]
---

## Context

Found reviewing PR #667 (2026-12-08):
- `existingLockfilePreemptsEddy` returns false when any edge is metadata-owned (new dependency, range drift). Probe: the npm 11.17 lock `npm-11-trigger-pin/esbuild-0.28.0-under-caret` with `{ esbuild: ^0.28.0 }` preempts Eddy; with `left-pad: ^1.3.0` added it does not.
- `EddyRequestBody` carries package.json edges and overrides only, never the lock.
- An adopted bundle's lockfile replaces the existing one (`installer.ts`: `existingLockfile = staged.lockfile`), so every pin is the resolver's fresh pick.
- PR #667 row "with an Eddy resolver configured, the pin still wins" (fresh bundle at 0.28.2, npm lock pinning 0.28.0) was red before #667 (installed 0.28.2). #667 covers only the lock whose sole metadata edge is a trigger pin.

ADR-0182 targets the cold no-lockfile run; `installer.ts` runs Eddy whenever no covering lock exists (`installer-lockfile.test.ts` asserts the attempt on a drifted lock); no row asserts what an adopted bundle does to the lock's still-valid pins. `npm install <name>` sets `updateNames`, which skips Eddy when a lock exists; only a package.json edit plus bare `npm install` reaches it.

## Question

Which behaviour for a lock that Eddy cannot fully replay?
- (a) Any existing lock preempts Eddy (standard incremental install).
- (b) Eddy request carries the lock's pins and the resolver keeps them (wire change, ADR-0195).
- (c) Eddy still runs, but the client declines a bundle whose lock moves a pin the existing lock still satisfies (no wire change; standard incremental install).
- (d) Keep as-is, declared as a ceiling.
