# ADR 0543: Resolve COI esbuild ranges to unmodified upstream Node twins

Status: Accepted
Date: 2026-10-20

## Context

esbuild-upstream-twin I1/I4/I5 replaces COI's exact generated client while
preserving no-COI's exact 0.28.0 admission and upstream SW-backed client (ADR-0539). Upstream 0.21.5/0.25.12/0.28.2 build and
async lifecycle run through their stock Node entry after generic Node fixes.
The installer still rejects older ranges and binds the generated client.

## Decision

- `InstallOptions.runtimeTier: 'coi' | 'no-coi'` is explicit host policy;
  omission retains the existing no-COI policy. Workbench's physical Worker
  owner selects COI; its no-COI installer selects no-COI. No ambient capability
  test or mutation of user overrides chooses acquisition.
- Keep the legacy exact recipe for no-COI. COI selects a distinct requested-
  range recipe: resolve esbuild-wasm with the requested esbuild range, retain
  every upstream file under esbuild-wasm, materialize a thin esbuild facade.
  Its main requires esbuild-wasm; bin requires its stock bin; version follows
  the resolution; types points to the twin's lib/main.d.ts. No runtime binding.
- Recipe templates use an explicit version placeholder, specialized after
  normal registry resolution. Compute file identities and recipe digest from
  that specialization. Replay selects recipe id + resolved version, without
  registry access. Fixed recipes keep their strict projection rules; the
  requested-range recipe uses ordinary registry dependency metadata, not an
  empty-dependencies admission ceiling. Lock entries retain those facts.
- Tier selection disambiguates equal trigger names. Existing user override
  precedence remains. A no-COI-incompatible request or COI lock pin fails by
  name with the no-COI tier; never silently replace the pin with 0.28.0.
- Catalog identity changes deliberately invalidate old traced locks, including
  other recipes. No migration (goal decision). Existing integrity, replay,
  rollback and publication checks stay authoritative.
- Neither active tier imports the generated esbuild runtime: COI uses its range
  recipe, no-COI uses the stock Node entry through SW children (ADR-0539).
  Remove the COI Vite version gate; preserve no-COI admission.
- COI oracle is unmodified esbuild-wasm on Node 24, captured per version/run.
  Stock Sync calls remain named loud gaps on Worker and execFileSync routes;
  COI does not retain generated-client validation-before-gap ordering.

## Consequences

In COI, no version allowlist, per-version facade patches, copied declarations or
native esbuild oracle. Verified versions remain a finite evidence set, not admission.
ADR-0539 retires the no-COI generated-client path. Fixture pins preserving the
existing no-COI byte oracle and the Vite starter pin remain independent.

## Corrections

- 2026-10-22 — no-COI also points `types` at the installed twin's unchanged
  `lib/main.d.ts`; remove its `exports`, matching upstream/COI package shape.
  The field resolves in Node10, Node16 and Bundler modes without copying
  declarations or an invalid exports target outside the package. Native
  esbuild 0.28.0 declaration bytes match the twin; real VFS language-service
  diagnostics and definitions match native TypeScript (5.9.3, Node 24.16.0):
  `tests/integration/esbuild-declarations.test.ts`.

- 2026-10-20 — current-catalog tier changes may retain the exact attested
  acquisition/version/bin placement. The selected recipe validates retained
  metadata before publication; cache SRI and the strict trace reader remain
  authoritative. No obsolete catalog trace is upgraded.
- 2026-10-20 — snapshot preflight verifies cache, then uses the same recipe
  selection and receipt writer to replace only generated facade files. All
  ordinary/upstream bytes and pins stay fixed: those ordinary tarballs are not
  in snapshot replay cache. Restore/application share this preflight. Omitted
  tier preserves the existing low-level helper behavior.
- 2026-10-20 — no-COI keeps the build-generated install identity; COI uses
  SHA-256 of that identity + NUL + `coi`. Snapshot source identities must be
  current before target-policy preparation; the existing stamp authority mints
  and checks the selected identity, retaining epochs/lock hashes/rollback.
- 2026-10-20 — PR-4: the new snapshot refusal assertion incorrectly required
  lowercase `no-coi`; existing admission says `no-COI`. Independent Contract
  reviewer accepted name/feature + case-insensitive tier instead; target
  preservation unchanged.
- 2026-10-20 — both policy identities are generated at build time. A runtime
  SHA import from the registry package violated the existing no-COI lazy-install
  graph proof; reading generated strings preserves that boundary. No extra
  lazy projection wrapper or relaxed loading criterion is needed.

- 2026-10-20 — fresh DEC-2/DEC-5 critic accepted COI-only partial supersession
  of ADR-0226 D1–D5 generated-runtime/oracle clauses (including D4 Sync
  validation-before-gap), ADR-0316 exact-runtime/CLI-gap clauses, ADR-0361
  fixed acquisition/replay, ADR-0371 generated binding/startup and ADR-0384
  D2/Alternatives. Stock Node differentials: 0.21.5/0.25.12/0.28.2. No-COI
  generated semantics/native oracle, common CJS interop, integrity/replay/bin
  authorities, ADR-0375 D6 pinned byte proof and starter pins remain.

- 2026-10-20 — integrate landed ADR-0539 and amended I4: no-COI runs upstream
  0.28.0 through SW children. Its old generated-client semantics/native oracle
  are superseded; exact admission and pinned build-byte proof remain.

- 2026-10-23 — ADR-0547 permits compact v5 tier projection after lock/payload validation without replay archives; ordinary replay validation remains mandatory.

- 2026-12-08 — lightningcss takes the same COI shape. The COI recipe is `rifty.shadow-substitution.lightningcss.wasm.v1` (requested range, upstream lightningcss-wasm, thin facade); no-COI keeps exact 1.32.0 (`lightningcss.v2`, now tiered no-COI). A COI owner of a baked (no-COI) snapshot therefore reprojects its lightningcss fact to `wasm.v1` at the baked pin (Corrections 2026-10-20).
  - Oracle: native lightningcss on Node 24, per verified version (`tools/shadow-registry/lightningcss-verified.json`). Differences of the upstream wasm build from native are declared, not patched: CSS-module hashes ignore `projectRoot` (compat `lightningcss.md`).
  - Entry check: a requested-range twin is admitted only when its own tarball `package.json` gives a file under `exports['.'].node` for each way the facade loads it. An ESM file is required as Node 24 does it (`require(esm)`). Otherwise the twin is refused with `NotImplementedError('<trigger>.node-entry')`, before any tree write, on fresh, npm-lock and traced installs alike. The packument is not consulted (replay reads none). The twins rifty runs are bounded by the `lightningcss-wasm` internals shim's proven range, `^1.32.0` (ADR-0188): outside it `NotImplementedError('shadow-registry.lightningcss@<version>')` on every install path before any tree write, unless an earlier admission check names its own feature (1.21.6 and older: `lightningcss.acquisition`). A dependency snapshot carries what an install admitted under its install-artifact identity; its ingress does not re-check the range. Every published twin in that range has the node entry, so the entry check guards newer 1.x twins only. Older twins are not proven; 1.21.7's node entry lacks `bundle`, `bundleAsync`, `composeVisitors`, which the facade re-exports (recorded fixture). An npm lock pinning a twin outside the range is refused the same way (was: installed as 1.32.0); `npm install lightningcss` re-resolves the declared range (a range below 1.32.0 must be widened).
  - Drift remedy: "no migration" stands. A lock traced under an older catalog fails `EBROKENLOCK`, as before, but the message now names the exit that works: nothing was installed; delete package-lock.json and install again; installed versions may change. Before, the message read only "shadow lockfile trace is malformed or unsupported". A dependency snapshot of an older build is refused by its install-artifact identity before its lock trace is read, with the snapshot's own exit: produce it again with this rifty. The repo's own traced locks are re-traced by repo tooling only (`tools/shadow-registry/tools/untrace-lockfile.ts`, unreachable from `packages/*`), which must keep every pin.
