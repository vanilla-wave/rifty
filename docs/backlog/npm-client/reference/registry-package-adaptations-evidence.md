# Registry package adaptations — evidence

## Baseline

PR #314 `df3cd222f`; source baseline `c64cb2ebb`. Node v24.16.0, Vitest 2.1.9.

`pnpm exec vitest run packages/workbench/src/workers/workbench-runtime-adapters.contract.test.ts packages/workbench/src/workers/vite-node-entry-edge.test.ts packages/workbench/src/workers/package-install-finalizer.test.ts packages/runtime-js/src/internal/worker-globals.test.ts`: 4 files, 42 passed (2026-09-07).

2026-10-20 correction: ADR-0539 retires the generated esbuild client from
no-COI execution; ADR-0543 retires it from COI. Both use upstream Node entries.
The 13 generated patches no longer belong to the active runtime inventory;
exact no-COI admission remains an explicit ceiling.

## Finite inventory

Classified 2026-10-16 under `docs/process/rules/fault-classes.md` §Guest-package
adaptations (goal `honest-guest-package-adaptations` I3). Owner history: PR #314
moved every row from Workbench/runtime-js to the registry; since then the `.vite`
exclusion (PR #314), the Vite CAC hook (ADR-0530) and the Vite root-watch and
root-URL policies (ADR-0533) are gone. `platform-gap` rows: the starter and default exact Vite pins (the CAC
hook is deleted) with esbuild Node-entry stand-ins retired by ADR-0539/0543. Sweep source: `esbuild-runtime-policy.json` `patches`,
`sass-embedded-policy.json`, the substitution catalog, `internalsShims`,
`bakedOverrides`, installed-file and launch preparations in
`tools/shadow-registry/src/runtime/`.

### Executable adaptations (installed bytes, generated twin source)

| Adaptation | Class | Authority | Loud drift anchor | Kill condition |
|---|---|---|---|---|

| `@emnapi/core@1.10.0` orphaned-reference guard in `napi_delete_reference`/`napi_reference_unref` (readable + minified) | `backport` | Rolldown WASI 1.1.5 child-thread cleanup: PR #270 real Node 24.16.0 + `NAPI_RS_FORCE_WASI=1` (Rolldown 1.0.3 crashes, 1.1.5 clean); no `@emnapi/core` release carries the guard (1.10.0, 1.11.0, 1.11.3, 2.0.0-beta.2 checked 2026-10-16); ADR-0384 D3 | missing file or drifted/partial anchor throws (`installed-files.ts`, `emnapi-core-install-policy.ts`); snapshot input proof (`check-dep-snapshot-artifacts.ts`); an initial restore prepares the bytes, a later apply source with unprepared bytes is refused (`workbench-snapshot-apply-preparation.contract.test.ts`); other versions are not patched (range: `npm-client/emnapi-orphaned-reference-version-coverage`) | the admitted Vite 8 closure no longer resolves `@emnapi/core@1.10.0` |
| Rollup `dist/native.js` → delegate to `@rollup/wasm-node/dist/native.js` (`internalsShims.rollup`) | `substitution-environment` | ADR-0027, ADR-0188, ADR-0343, ADR-0399; compat `incompatible-packages.md` | range `^4.0.0` refused outside (`shadow-shims.ts`); `@rollup/wasm-node` installed in version lockstep or refused, so the delegate re-exports the same-version upstream WASM build | none |
| LightningCSS facade over upstream `lightningcss-wasm`: COI the requested range (recipe `rifty.shadow-substitution.lightningcss.wasm.v1`), no-COI exact 1.32.0 (`rifty.shadow-substitution.lightningcss.v2`); legacy `internalsShims['lightningcss-wasm']` | `substitution-environment` | ADR-0156, ADR-0188, ADR-0361, ADR-0371, ADR-0543; `docs/public/compat/lightningcss.md` | admission, dependency projection, the twin's tarball node entry (`lightningcss.node-entry`), digests (`npm-client` shadow `admission.ts`/`substitution.ts`); legacy range `^1.32.0` refused outside | legacy shim: the legacy table retires; recipe: none |
| lightningcss twin hashes CSS-module names from the absolute filename (upstream lightningcss-wasm ignores `projectRoot`; both recipes, both tiers) | `substitution-environment` (declared ceiling) | upstream lightningcss-wasm 1.32.0/1.33.0 on Node 24 (reproduced without rifty, 2026-12-08); compat `lightningcss.md`, `vite-command.md` | `tests/browser-unit/vite-css-build.spec.ts` declared-ceiling step: rifty's prefix equals the wasm one recorded for the guest root at the lock's twin version | upstream wasm honours `projectRoot` (then the evidence set moves to that version), or an ADR adopts rifty-side relativisation (`npm-client/lightningcss-wasm-project-root-hash`) |
| Sass facade `sass-embedded@1.100.0` over `sass@1.100.0` (`sass-embedded-policy.json` ids `clean-export-namespace`, `embedded-info`, `exception-message-prefix`, `exception-span-url`, `absolute-file-stacks`, `embedded-alert-color-default`, `compiler-dispose-errors`, `compiler-identity`, `legacy-logger-routing`; declared divergence `sync-compile-async-importer`; bin gates) | `substitution-environment` | ADR-0344, ADR-0361; compat `sass-embedded.md` | exact-only admission, projection, digests | none |
| Vite 8.0.16 manifest override `@napi-rs/wasm-runtime` → `npm:@napi-rs/wasm-runtime@1.1.6` (visible in the project manifest; a caller value wins) | `upstream-edge` | real npm 11.17.0 + Node, forced WASI: 1.2.0 fails, 1.1.6 works (`docs/backlog/playground/reference/vite8-wasi-runtime-closure-probe.md`); ADR-0336 D1-D5 | exact declaration `8.0.16` only; snapshot manifest equality (`check-dep-snapshot-artifacts.ts`) | the admitted Vite 8 closure imports Rolldown unmodified under forced WASI (ADR-0336 D5 re-proof) |

The retained exact no-COI facade still gates `esbuild.cli` (ADR-0316) and
carries the historical adapter binding in its install receipt. SDK execution
uses its upstream Node API branch; it does not activate that adapter.

### Catalog substitutions

| Substitution | Class | Authority | Loud drift anchor | Kill condition |
|---|---|---|---|---|
| `esbuild` → requested upstream `esbuild-wasm` version in COI / exact 0.28.0 in no-COI (ADR-0543), `lightningcss` → requested upstream `lightningcss-wasm` version in COI / exact 1.32.0 in no-COI, `sass-embedded` → `sass@1.100.0` (catalog-derived `bakedOverrides`) | `substitution-environment` | the recipes above | recipe admission (exact/semver), digests | none |
| Fixed-version recipes replace an npm-written lock's trigger pin: no-COI `esbuild` → 0.28.0, no-COI `lightningcss` → 1.32.0 (npm pins 0.28.2 for Vite 7, 1.33.0 for Vite 8.0.16; measured 2026-12-08) | `substitution-environment` (declared ceiling; COI range recipes replay the pin, ADR-0361 Correction 2026-12-08) | ADR-0543, ADR-0361; compat `esbuild-js-api.md`, `lightningcss.md` | `packages/npm-client/src/installer-npm-lock-trigger-pin.contract.test.ts` pins the replacement per tier; the substitution line names the installed version | a no-COI range recipe serving the pinned version (`npm-client/no-coi-fixed-twin-replaces-lock-pin`, user question open) |
| `bcrypt` → `bcryptjs@3.0.3` (`bakedOverrides.bcrypt`) | `substitution-environment` | ADR-0006 D-005, ADR-0051 D2; compat `incompatible-packages.md` (❌ since 2026-10-16) | exact pin `bcryptjs@3.0.3` (2026-10-16; before, the requested range was reused, `bcrypt@5.1.1` → `No matching version for bcryptjs@5.1.1`): every `bcrypt` range resolves that one version, a registry without it fails `No matching version` | **install broken** (Chromium, 2026-10-16, after the pin): `npm install bcrypt` and `bcrypt@5.1.1` → `+ bcryptjs@3.0.3`, then `install failed: Installed package bcrypt has no top-level lock version` (the substitution is not placed at the requested name); repair: `npm-client/bcrypt-substitution-install` |

### Load-time twin catalogue (`@riftydev/shadow-registry/twins`, `redirect` hook)

| Adaptation / ceiling | Class | Authority | Loud drift anchor | Kill condition |
|---|---|---|---|---|
| `esbuild` (`>=0.21.5 <0.29.0`) → same-version `esbuild-wasm` (`lib/main.js`, `bin/esbuild` load-time `redirect`) | `substitution-environment` | ADR-0384, ADR-0543; compat `incompatible-packages.md`, `esbuild-js-api.md` | range gate `NotImplementedError('twin-catalogue.esbuild@<ver>.range')`, `missing-twin`, `entry-drift`; verified against live Node 24.16.0 native `esbuild` at 0.21.5, 0.25.12, 0.28.1, 0.28.2 (range probes, `tests/integration/fixtures/twin-substitution-node-oracle.json`), 0.28.2 async API and 0.28.0 bin in `tests/integration/twin-substitution-parity.test.ts`; `require.resolve('esbuild')` returns twin path; kernel-backed sync API throws `NotImplementedError('worker_threads.Worker.transferList.MessagePort')` | none (native binary cannot run in browser) |
| `rollup` (`^4.2.0`) → same-version `@rollup/wasm-node` (`dist/native.js` load-time `redirect`) | `substitution-environment` | ADR-0384, ADR-0188, ADR-0399; compat `incompatible-packages.md` | range gate `NotImplementedError('twin-catalogue.rollup@<ver>.range')` (4.0.0–4.1.4 lack `xxhashBase64Url`, 4.1.5–4.1.6 lack `parseAsync`), `missing-twin`, `entry-drift`; verified against live Node 24.16.0 native `rollup` at 4.2.0, 4.42.0, 4.64.5, 4.70.2 (range probes, `tests/integration/fixtures/twin-substitution-node-oracle.json`), 4.42.0 and 4.64.5 in `tests/integration/twin-substitution-parity.test.ts`; pure-JS rollup files load untouched from original tree | none (native `.node` binding cannot run in browser) |
| `lightningcss` (`^1.23.0`) → same-version `lightningcss-wasm` (`node/index.js` → `wasm-node.cjs`, `node/index.mjs` → `wasm-node.mjs` load-time `redirect`) | `substitution-environment` | ADR-0384, ADR-0543; compat `incompatible-packages.md`, `lightningcss.md` | range gate `NotImplementedError('twin-catalogue.lightningcss@<ver>.range')` (`<=1.22.1` lack `wasm-node.cjs`), `missing-twin`, `entry-drift`; verified against live Node 24.16.0 native `lightningcss` at 1.23.0, 1.29.3, 1.32.0, 1.33.0 (range probes, `tests/integration/fixtures/twin-substitution-node-oracle.json`), 1.32.0 and 1.33.0 in `tests/integration/twin-substitution-parity.test.ts`; inherits upstream `projectRoot` CSS-module hash ceiling. 1.33.0 WASM adds a default initializer to CJS and ESM (export sets checked against Node) | none (native `.node` binding cannot run in browser) |
| Disk-readers and bundler-internal resolvers bypassing the module loader (W6: `vite` `optimizeDeps`/`this.resolve`/SSR `noExternal`, `esbuild` `onLoad`, `rollup` bundling `dist/native.js`, `package.json` `main` + `fs.readFileSync`) | `substitution-environment` | compat `incompatible-packages.md`; `docs/backlog/runtime-js/load-time-substitution-disk-readers-ceiling.md` | disk bytes remain those of the original packages. Vite starter builds match Node hashes, optimizeDeps probes compared lengths and markers; executing an inlined native wrapper or raw `readFileSync` throws loudly at runtime | none (keeping `node_modules` unmodified on disk without VFS-level file lying) |
| `rolldown` (`@rolldown/binding-wasm32-wasi`) shared-memory requirement (no-COI W1) and 1 GiB initial shared linear memory reservation (COI W2) | `substitution-environment` | ADR-0469, `@rolldown/binding-wasm32-wasi@1.4.0/rolldown-binding.wasi.cjs:13646-13649` (`WebAssembly.Memory({ initial: 16384, maximum: 65536, shared: true })`); compat `vite-command.md`, `incompatible-packages.md`; `docs/backlog/npm-client/rolldown-wasm-shared-memory-ceiling.md` | no-COI throws `ReferenceError: SharedArrayBuffer is not defined` (launch or installed binding refusal planned in `distribution/nocoi-twin-delivery-and-w3`); COI loads unmodified with `cpu=wasm32` | upstream `rolldown` publishes a non-shared / lower-initial-memory wasm build |
| `@parcel/watcher` — no working wasm twin (W8) | `upstream-edge` + `platform-gap` | live Node 24.16.0 (`@parcel/watcher-wasm@2.6.0`/`2.5.6` fail `napi-wasm` `env.table`; `2.5.1` emits extra `"update"` event); `packages/runtime-js/src/builtins/fs-watch.ts:290` (`NotImplementedError("fs.watch.encoding:'buffer'")`); compat `incompatible-packages.md`; `docs/backlog/runtime-js/parcel-watcher-wasm-ceiling.md` | excluded from `TWIN_CATALOGUE`; compat stays ❌ | upstream ships a Node-24-clean `@parcel/watcher-wasm` without extra events AND rifty implements `fs.watch({ encoding: 'buffer' })` |

### Launch preparations (no package bytes changed)

| Preparation | Class | Authority | Loud drift anchor | Kill condition |
|---|---|---|---|---|
| Vite CLI mode grammar (`viteCliMode`), `.bin/vite` preview scope and label | `substitution-environment` | ADR-0543 removes COI version/startup gating; ADR-0539 removes no-COI adapter preparation; ADR-0174/0317/0326 retain preview routing | real Vite 6 CLI reachability, Vite 7/8 lanes; existing grammar probes | preview scope: none |
| Starter and default exact Vite pins: playground `vite`/`react-vite` seeds `vite@7.3.6` (`DEFAULT_VITE7_VERSION`, PR #341), the `vite8` seed and the Workbench Vite default `8.0.16` (`project-defaults.ts`) | `platform-gap` (retained pins; COI esbuild refusal retired by ADR-0543, Vite 8 manifest override remains) | `docs/backlog/distribution/reference/pr-341-starter-version-repair.md`, ADR-0317, ADR-0336; platform item `npm-client/vite-7-3-7-from-scratch-esbuild-refusal` | `apps/playground/src/templates/vite-version.contract.test.ts` pins the Vite 7 seeds (the 8.0.16 pins: the manifest-override row); starter pin retirement remains separate from COI gate removal | the starters declare Vite's own range (`^7` / `^8`) and their lanes pass |
| `NAPI_RS_FORCE_WASI=1` in dev-server children and `.bin/vite` spawns (`launch.ts`, `vite-cli-prep.ts`) | `substitution-environment` (napi-rs's public selector for the published WASI binding; guest-visible env key) | ADR-0534 | a napi-rs loader that cannot load its WASI binding throws with the WASI error in its cause chain (Rolldown 1.0.3 loader); the loader's native-then-WASI fallback runs in the Vite 8 lanes | the Vite 8 lanes and a napi-rs-loaded package pass without the key (`npm-client/napi-rs-force-wasi-launch-env`) |

Runtime worker realm compatibility supplies generic Node/WebIDL globals, not package recognition. npm schema-one recipe ids preserve old persistence rejection. Public Vite project intent, templates, oracles and host build tools may name packages.

## Carrier decision

Independent read-only DEC-2 agent inspected raw source and ADRs. Registry `./runtime` bundles finite implementations; `./` and `./internal` remain data-only. Supply keepalive as a callback; no registry import of Workbench/npm/runtime. Realm-shared registry identity preserves duplicate-bundle identity. Reuse installed-tree bytes, admission and FIFO; no new delivery/cache/coordination authority. See ADR-0384.

## RED

`pnpm exec vitest run packages/workbench/src/workbench/ordinary-package-files.contract.test.ts tools/checks/package-adaptation-ownership.test.ts`: 2 files, 6 failures (2026-09-07). Real owner snapshot omits notes; archive roundtrip drops notes; foreign archive rejects `.vite`. Three ownership checks expose Workbench implementations, runtime package key and generic Vite provenance. No import/typecheck failures.

Contract review corrected the archive fixture: portable archive paths are relative. After changing both archive assertions/fixture to `.vite/notes.txt`, `pnpm exec vitest run packages/workbench/src/workbench/ordinary-package-files.contract.test.ts` still has 3 failures; foreign import now specifically throws `Playground archive path uses reserved segment ".vite"`. Original foreign-import failure was path normalization, not package classification; that original claim is withdrawn.

## Implementation checks

Targeted migration suites: 129 tests passed; scoped package typechecks and `check:arch` passed. Registry owns helper defaults too; Workbench only re-exports them.

Judging criteria changes (ADR-0384 / PR-4): archive/snapshot tests now retain `.vite`; runtime identity tests follow the registry carrier; esbuild replay fixture keeps independently pinned exact bytes/hash with the renamed carrier; extraction provenance points to successor files without dropping original entries; boundary coverage grows to all production Workbench workers. No package semantic row removed.

Express oracle: Node v24.16.0, actual npm express@4.21.2 installed in a disposable workspace; exact `/proof.cjs` guest from `tests/browser-unit/registry-package-ownership.spec.ts` executed with `node proof.cjs` → `200 EXPRESS_REGISTRY_OK`, exit 0. Same program is the browser carrier.

First full `pnpm pr:check`: build/types/arch and Node parity passed; 4 test files failed (98 failures, zero Vitest timeouts), same files reproduced in one isolated rerun. Failures were the old exact facade hash/length, snapshot/archive exclusion expectations and diagnostic prefixes. Compatibility gate also observed the uncommitted generated document change; committed with implementation. These are not reported as a passing full gate.

## Browser acceptance

Chromium `playwright.browser-unit.config.ts`, isolated port 5529, workers=1:

- `esbuild-vite-contract.spec.ts`: all six scenarios passed across initial run and corrected Vite 7 rerun. Direct CJS/ESM identity without Vite, unsupported admission, cache replay, actual Vite8 WASI alias/consumer, build/dev/preview, Vite7 config graph/optimizer/Node differential and offline reopen. Initial stale realm/digest probe references corrected; no semantic expectation weakened.
- `sass-vite-contract.spec.ts`: real Node differential + Vite7 SCSS dev/HMR/build offline passed.
- `workbench-vite-lifecycle.spec.ts`: optional public helper A→B→A, files and HMR passed.
- `registry-package-ownership.spec.ts`: ordinary `npm install` → Express HTTP response → explicit stop; `.vite` file snapshot, archive export/import and persisted owner reopen passed (13.5s).

The initial Express probe omitted the explicit first install (fixture open only prepares deferred materialization). After correcting that, automatic command drain stayed pending after the real 200 response; identical on unchanged `df3cd222f`, Node exits 0. Final server carrier uses user stop after response. This pre-existing automatic-drain gap is recorded in `docs/backlog/runtime-js/express-http-close-command-drain.md`; no new close/drain promise is claimed by the ownership migration.

Headerless `playwright.no-coi.config.ts`, ports 5541–5543, workers=1: 6 passed (2.1m). Generic resident SW preview, memory-tree restart, real Vite HMR/wedge restart, exact OPFS reload, real COI/no-COI dist parity and Vite8 threaded-WASM named rejection.

`pnpm test:client-bundles`: PASS; 15 first-party + 72 external packed tarballs, strict consumer TypeScript/build, generic SDK/Worker graphs and loading proofs. min/gzip bytes: main 56861/18031, SW 14056/4828, generic 725778/213598, toolchain 797038/236458; all existing ceilings preserved.

Final inventory sweep: shell/terminal `real-vite` modes are retained host/persistence discriminators, help text names example programs; WASI package mentions motivate generic syscall behavior. No additional executable guest-package adaptation found outside registry.

`pnpm test:packed-consumer`: PASS (95s); external tarball-only Workbench consumer, TypeScript/build, real Vite preview + HMR in fresh Chromium.

Production `playwright.prod.config.ts`, port 5550, workers=1: 2 passed (36.8s), fresh app build; owner/dev-server LIVE and child global/module Buffer identity preserved.

Final browser probe rerun: 7/7 esbuild/Vite/Express scenarios passed (1.0m). Additional paired Vite8 acceptance: optional Vite helper and ordinary npm-dev-server with explicit compatible manifest/dev script both pass build/dev/preview, real browser rendering, no esbuild fetch/publication (2/2, 30.8s). The shared render helper requires a server project's ready handle; the preliminary node-cli carrier ran its noop and supplied no handle, so the ordinary carrier correctly uses npm-dev-server and its user dev script.

## Final verification

`pnpm pr:check` on `c31cd02ae759a3e6eea7515da33e3297d4f1ab3d`: 25/25 PASS; unit 223.2s, Node parity 60.5s; no failing-file rerun in this final gate. Independent Final+GREEN: 32/32 coverage, zero blockers, goal complete. Reviewer independently ran 111 focused tests and the real Node Express oracle.

Reviewer advisory verified against original `df3cd222f`: standard `snapshots:bake` also resolves PostCSS 8.5.26 → 8.5.28 in all three snapshots (nine package files changed). No added adaptation or override; existing semver ranges selected the newer patch. Real browser/build/packed acceptance above covers the resulting trees. This dependency refresh is part of the delivered artifacts, not claimed as a move-only change.
