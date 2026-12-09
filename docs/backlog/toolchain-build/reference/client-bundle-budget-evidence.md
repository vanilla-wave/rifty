# Client budget proof

2026-12-09: `pnpm test:client-bundles --keep` on PR #735 head
`9532cedce28b5b8d69657d65bf6c86afa9a4dc9b` (merged main `69a8785` + #735): 15 first-party
tarballs, strict TypeScript, splitting/minification and fresh Chromium 148. Node 24.16.0 /
esbuild 0.28.0. The packed proofs passed; only the generic gzip ceiling failed (333426 > 332000 B),
as in the merge queue (run 48287752110). Report includes readiness-joined JS requests.

Cause: cumulative runtime growth, no single leak. Generic gzip per merged PR (merge_group logs):
316309 (#643, 2026-12-07) … 317865 (#664) → 323883 (#721, +6018) → 323956 (#725) → 324436 (#730)
→ 326013 (#736, +1577) → 331878 (#728, +5865) → 333426 (#735, +1548). Inbound PRs, against which
the headroom was judged, each measured alone against `main` 69a8785 (generic gzip 331878, toolchain
gzip 377566) under the heavy lock: #729 generic +4373 / toolchain +8096; #732 generic +6268 (toolchain not
measured); #733 generic +5912 / toolchain +6938, main gzip 33432; #726 generic +201 / toolchain
+5210; #735 generic +1548. If all land: generic ≈350 KB, toolchain ≈400 KB measured plus #732's
unmeasured share (≈406 KB if it equals its generic delta) gzip — gzip is not strictly additive —
against the new 501000 / 569000.

User accepted this rebaseline 2026-12-09; size reduction is the user's, later (sandbox capability atomicity) — no trimming or size mechanism now.

Same rule as 2026-09-13: measured cleaned bytes ×1.5, rounded up to 1000 B. Keep the lazy
`default-vfs` entry and its measured provenance: no product shrinkage for the gate.

| Artifact | cleaned min/gzip B | old ceiling min/gzip B | new ceiling min/gzip B | reintroduced leak min/gzip B |
|---|---:|---:|---:|---:|
| main | 96062 / 30047 | 128000 / 40000 | 145000 / 46000 | 204107 / 62717 |
| sw | 17339 / 6094 | 23000 / 8000 | 27000 / 10000 | 125502 / 38769 |
| generic | 1084915 / 333426 | 1124000 / 332000 | 1628000 / 501000 | 4637393 / 1354725 |
| toolchain | 1219763 / 379215 | 1284000 / 386000 | 1830000 / 569000 | 4772082 / 1400345 |

Every leak crosses both new ceilings (leak / ceiling: main 1.41 / 1.36, sw 4.65 / 3.88, generic
2.85 / 2.70, toolchain 2.61 / 2.46); the compiler sits in the leaked generic/toolchain eager
graphs. `historical` keeps the original 2026-09-07 leak; `previousCleaned` now holds the
2026-09-13 cleaned report (`db50e46b2`); `cleaned` and `leaked` carry today's reports and browser
request ledgers on the same tarballs.

Reproduction after the packed command retains its consumer directory:

```js
const { measureClientBundles } = await import(`${consumer}/measure-bundles.mjs`);
const { observePackedWorkerBoot, accountPackedBootRequests } =
  await import('./tests/integration/client-bundle-browser-proof.mjs');
const report = await measureClientBundles({ injectLeaks: true });
const boot = await observePackedWorkerBoot(consumer, report);
await accountPackedBootRequests(consumer, report, boot);
```

Leak calibration retains the real io namespace in main/SW and the actual
source-map-identified browser compiler in generic/toolchain eager graphs. Fresh
Workers reach readiness (3 samples each). Raw npm TypeScript is not this browser
oracle: the probe uses the runtime's shipped browser compiler.

Existing compiler-eager, missing artifact/provenance/observation and unaccounted-boot-JS
assertions remain. The independent packed SDK io-provenance guard (≤5120 B) is unchanged; so are
compiler eval/preload/fetch faults, VM/SDK/install/agent behavior proofs.
