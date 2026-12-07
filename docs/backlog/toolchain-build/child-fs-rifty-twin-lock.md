---
area: toolchain-build
status: draft
title: Should the child-fs perf scenario carry a rifty-written twin lock, so its gate replay reads no packument?
created: 2026-12-07
why: The child-fs scenario's npm-written lock is the one gate input (with the npm-lock replay test) that still reads live packuments in lock lanes — three of the four allowlist entries (ADR-0586 §Allowlist).
sources: [tools/registry/metadata-allowlist.json, tools/perf/child-fs/scenario.mjs, tools/perf/child-fs/scenario-lock.json, docs/adr/toolchain-build/0586-gate-lanes-install-from-committed-lockfiles-no-stored-registry-answers.md]
code:
  - tools/perf/child-fs/scenario.mjs
  - tools/perf/child-fs/scenario-lock.json
  - tools/registry/metadata-allowlist.json
---

## Context

Observed 2026-12-07 (CI-throughput PR 2b, facts):

- `tools/perf/child-fs/scenario-lock.json` is npm 11's lock of the child-fs workload, with
  esbuild 0.28.0 and rollup 4.68.9. The perf native golden pairs with it (`npm ci` + build,
  lock sha256 asserted; `scenario.mjs` header: "never rifty output").
- Browser-unit (COI) and no-coi specs seed it. Rifty's replay of an npm lock asks for:
  - the `esbuild-wasm` packument, for the substitute;
  - the `@rollup/wasm-node` packument, for rollup's lockstep companion;
  - the `@napi-rs/lzma-linux-x64-gnu` packument (an exact optionalDependency of that
    companion).
  These are three allowlist entries, scoped to these specs by the lane reporter.
- npm cannot replay a rifty lock: a trigger entry (`node_modules/esbuild`) has no `resolved`.
  So the scenario cannot simply switch to a rifty lock without losing its native golden.
- The manager kept the npm lock (2026-12-07). A perf scenario that is no longer comparable
  with its native golden is a worse loss than three packument reads, and those reads cannot
  drift: each version is fixed by the lock (ADR-0586 §Allowlist).

## Question

**owner: manager** — should child-fs carry a rifty-written twin lock beside the npm lock,
for the gate's replays only?
- The twin needs a contract row proving it is the same tree as the npm lock: the same names,
  versions and integrity for every non-substituted entry.
- Then the three entries leave the allowlist, and the native golden keeps the npm lock.

Trigger:
- a queue candidate ejected by an allowlisted live read (an outage block naming one of the
  three keys); or
- the perf golden moving off `npm ci`.
