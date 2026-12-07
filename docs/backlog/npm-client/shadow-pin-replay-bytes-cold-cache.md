---
area: npm-client
status: draft
title: What should install do when a lock's shadow-substituted pin has no replay bytes in a cold cache?
created: 2026-11-23
why: After a frozen v5 snapshot on a cold shared cache, install over a lock with a shadow-substituted pin fails `EBROKENLOCK` (outcomes: ADR-0547 §Consequences) — loud, accepted, and the message names cause and exits; a lock-preserving network route is undecided.
user_story: As an editor developer using a frozen prepared Vite snapshot, I want `npm install` (or adding a package) to either succeed or tell me what to do; today it fails with EBROKENLOCK naming the substitute; from the terminal only a lockless re-resolve (versions may change) is open.
sources: [PR-388, docs/adr/toolchain-build/0586-gate-lanes-install-from-committed-lockfiles-no-stored-registry-answers.md, docs/adr/distribution/0547-frozen-prepared-dependency-snapshots.md, docs/adr/playground/0346-baked-dependency-snapshots-carry-replay-tarball-cache.md, docs/adr/npm-client/0361-lock-replay-admits-the-attested-recipe-pin-request-admission-unchanged.md, docs/backlog/playground/snapshot-carries-substituted-bytes-twice.md]
code:
  - packages/npm-client/src/installer-walk.ts
  - packages/npm-client/src/internal/shadow/substitution.ts
  - packages/workbench/src/workers/no-coi-frozen-install.contract.test.ts
  - packages/workbench/src/workers/no-coi-frozen-vite-install.contract.test.ts
  - tools/registry/metadata-allowlist.json
---

## Context

Observed 2026-11-23 (PR #388 cross-review, carrier
`packages/workbench/src/workers/no-coi-frozen-install.contract.test.ts`):
a lock pin whose acquisition is a shadow substitution
(`acquisition.kind === 'registry'`, `installer-walk.ts` →
`readRegistryShadowReplayCache`) reads its bytes only from the shared tarball
cache (`internal/shadow/substitution.ts`, `missingShadowReplayBytes`).
Replay snapshots carry exactly those bytes; frozen v5 omits them by design.
Outcomes after frozen on a cold cache (Vite 7.3.6 and a LightningCSS
mechanism case, including the direct-request and lockless registry routes) are
owned by ADR-0547 §Consequences and its carriers
`no-coi-frozen-vite-install.contract.test.ts` /
`no-coi-frozen-install.contract.test.ts`. The lock-replayed pin refuses network
by the zero-registry-read replay rule (originally ADR-0335, grafted into
ADR-0361; ADR-0346).

Accepted today (ADR-0547, goal compact-dependency-snapshots decision
2026-10-23): no install ban, no network fallback, no reinstall promise. Docs
state the remedy (replay snapshot or warm cache). Not a defect of PR #388.
The error text (former question 1) names cause and the exits its reader can
run since 2026-11-23 (ADR-0547 §Decisions); a terminal has no exact-reinstall
exit, only the lockless re-resolve.

No match in `docs/adr/README.md` §Declined concepts or backlog titles; the
neighbouring `playground/snapshot-carries-substituted-bytes-twice` is about
replay deduplication, not the cold-cache error.

Observed 2026-11-23: the refusal comes after the ordinary lock tarballs are
fetched (11 for Vite 7.3.6, `no-coi-frozen-vite-install.contract.test.ts`);
the lock alone already names every substituted pin, so a cache check could
refuse before any download. Not decided; behavior unchanged.

Observed 2026-12-06 (CI-throughput registry probe, rifty's npm client on a
clean VFS with an empty tarball cache, no snapshot involved; not run in a
browser — clean VFS ≈ fresh browser storage is an inference): the same refusal
hits a plain rifty-written lock of `vite@8.0.16` (lightningcss-wasm),
`esbuild@0.28.0`, `vite@7.3.6` (esbuild-wasm): `CLEAN-VFS seeded=false … err=EBROKENLOCK`;
`seeded=true` installs with 0 packuments. `rollup@^4` (companion
`@rollup/wasm-node`) replays from rifty's lock on a clean VFS with 0 packuments.
The lock records the substitute's acquisition (`acquisition.name`,
`.resolved` in the lock; version + integrity per `LOCK-REGISTRY-ACQUISITIONS`
and ADR-0361). npm-written locks of esbuild 0.28 / vite 8 / rollup 4 replay
on a clean VFS asking 1–2 packuments live (rollup: `@rollup/wasm-node` and
`@napi-rs/lzma-linux-x64-gnu`, the latter not a substitute); vite 7.3.6 with
an npm lock not measured. Probe data: CI-throughput reports `registry-probe/`
(`q4/subst.tsv`, `probe/q1c.tsv`), outside the repo.

Why it surfaced: CI throughput, not a user request — CI lock lanes (ADR-0586)
cannot use rifty-written locks for trees with registry shadow acquisitions,
so they use npm-written locks and keep 4 packuments live
(`tools/registry/metadata-allowlist.json`).

## Question 1 — decided 2026-12-07: (b), narrowly

The user delegated it to the program manager («если нет — выбери сам»), who chose
(b): on a cold cache a lock-replayed substituted pin fetches exactly the tarball its
lock acquisition records — name, version, `resolved`, integrity checked before any
cache/tree write — through the transport and origin handling every lock pin uses; no
metadata read, no re-resolution, no version change, lock not rewritten. No registry
configured or a failed download keeps `EBROKENLOCK` (`shadow-replay-cache-miss`) with
its cause and the exit that works in it (download failed: run install again, or the lockless
exit; no registry: configure one or provide the tarball — the lockless exit needs a registry too). Real npm 11 in the same state: tarball by `resolved`,
0 packuments, lock unchanged (`reference/npm-11-cold-cache-lock-replay-probe.mjs`).
Built and carried: ADR-0547 §Decisions/§Consequences 2026-12-07 (amends ADR-0346/0361).

## Remaining (CI-throughput PR 2)

Not built here: CI lock lanes (ADR-0586) switch the trees with registry shadow
acquisitions to rifty-written locks; lane start prefetches the substitute tarballs
those locks record (their `rifty.shadowSubstitutions` acquisitions, not only
`packages` entries); `tools/registry/metadata-allowlist.json` shrinks to the one
entry an npm-lock replay test needs (`lightningcss-wasm`, manager 2026-12-07). Done
2026-12-07 (PR 2a): `real-vite`'s rifty-written preset lock replays, the e2e lane is
`lock`, the five `@registry-lock-ceiling` tests run on it (ADR-0586 §Presets).

Owner: npm-client (decision), toolchain-build (PR 2).

Observed 2026-12-07 (CI-throughput PR D, e2e lane): the `real-vite` preset's
rifty-written gate lock (`tests/e2e/fixtures/preset-locks/real-vite/`) fails
replay in a fresh browser with this refusal (esbuild-wasm). An npm-written lock
installs but replay rewrites `package-lock.json` (`git status` dirty). Five e2e
tests held the e2e lane's flip to `lock` until Q1 was built; released 2026-12-07
(PR 2a, Remaining above).
