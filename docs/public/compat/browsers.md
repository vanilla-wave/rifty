# Browser support — 2026-09-29

Hand-maintained, dated evidence; ADR-0469. Node API compatibility is a separate axis.
A computed version floor is **not** an executed support claim. Run
`checkSandboxSupport` in the actual host; CSP, storage and memory can refuse a recent browser.

Legend: `N` computed minimum; `⚙N` prerequisite probe only; `✅N` named lane passed
on that build; `⚠N` lane with recorded product failures; `❌` unsupported with reason;
`❓` not characterized. A Playwright WebKit build is not Safari.
Chromium is supported/gating; Firefox verified and WebKit capability-verified are
record-only (manual dispatch, no schedule, no release gate). Firefox's last lane reading is
2026-09-27 (no-COI 109/110, run 36356372850); the lane is not run (user 2026-12-08).

## Computed minimums

Numbers below are computed, **no ✅**. ES2022 ceiling + guarded optional builtins.
Persistent = `persistence: 'required'`, OPFS replica. Ephemeral = explicit memory.
Default `preferred` uses OPFS when available, otherwise memory with the reason in
`vfs.reason`; missing `FileSystemFileHandle.createWritable` now takes that fallback.
`required` refuses the missing API at boot; root failure retains the native cause.

| Mode / persistence | Chrome | Edge | Firefox | Safari macOS | Chrome Android | Safari iOS | Samsung Internet | Yandex |
|---|---|---|---|---|---|---|---|---|
| Non-COI / ephemeral | 98 · clone · ❌108 sdk-import | 98 · clone | 114 · modules | 16.4 · decompress | 98 · clone | 16.4 · decompress | 18 · clone | ❓ exact build needed |
| Non-COI / persistent | 108 · sync OPFS · ❌108 sdk-import | 108 · sync OPFS | 114 · modules | 26 · writable | 109 · OPFS | 26 · writable | 21 · OPFS | ❓ exact build needed |
| COI / ephemeral | 98 · clone · ❌108 sdk-import (inferred) · ⚠108 Workbench | 98 · clone | 145 · waitAsync | ❌ credentialless | 98 · clone | ❌ credentialless | 18 · clone | ❓ exact build needed |
| COI / persistent | 108 · sync OPFS · ❌108 sdk-import (inferred) · ⚠108 Workbench | 108 · sync OPFS | 145 · waitAsync | ❌ credentialless | 109 · OPFS | ❌ credentialless | 21 · OPFS | ❓ exact build needed |

`❌108 sdk-import`: executed on Playwright Chromium 108.0.5359.29, headerless (non-COI)
protocol page; `@riftydev/sdk` import itself throws (main-thread sync WASM >4KB
refused): bundled cjs-module-lexer `initSync` runs at import, before mode or storage
choice. `(inferred)`: COI marks follow from that SDK import graph; no COI SDK run.
Only 108 itself failed; affected version range unmeasured;
[finding](../../backlog/runtime-js/chromium108-sdk-sync-wasm-import.md). Edge shares
that Chromium base, but no Edge build was run: no mark.

`⚠108 Workbench`: executed 2026-11-26 on Playwright 1.28.1's Chromium 108.0.5359.29 (driven by
Playwright 1.60, macOS arm64), whole COI browser-unit lane (ephemeral and persistent cases), PR #470
branch at `5e064a606` (port-ref source changed mid-run; not re-run whole later): 424 cases, 373 passed,
49 failed, 2 skipped. The owner boots and opens projects, persistent under `required` on the default
namespace too; the earlier `❌108 owner-boot` (`message-port-ref: no native detached getter`,
`ArrayBuffer.prototype.detached`, Chrome 114 per MDN BCD 8.1.8) is fixed with #470, and
`check:es-floor` rejects such by-name reads. The node-streams carrier passes there (21 + 1 declared
skip). Product red classes: Vite 8 config load (`Failed to construct 'URL'`); `ReadableStream` async
iteration in fetch/Blob bodies (Hono, multipart); `structuredClone` of Errors; `Blob#bytes`; legacy
`node:url` IDNA hosts; OPFS `Name is not allowed.` for a space-padded namespace (`required` fails,
`preferred` runs memory-backed); three hangs; V8 message/stack text. Plus guest programs using
`Float16Array`/`ArrayBuffer#transfer`/`Symbol.dispose`, and test-infra reds.
[Finding with exact errors](../../backlog/distribution/chromium108-coi-browser-unit-reds.md),
[fix evidence](../../backlog/runtime-js/reference/chromium108-workbench-owner-boot-evidence.md).
Chromium 113.0.5672.53 (Playwright 1.33.0): port-reference specs 11/11 and the streams carrier
(21 + 1 declared skip) only, no mark; 109–112 not measured. The computed floors above are not moved.

Bindings: clone = `structuredClone`; modules = module Workers; decompress =
`DecompressionStream`; writable = `FileSystemFileHandle.createWritable`; sync OPFS =
synchronous `getSize/truncate/flush/close`. `Atomics.waitAsync` is optional/guarded
in shared code but required by the COI support probe. D-001 requires
`COEP: credentialless`; WebKit ignoring it is the COI exclusion. No `require-corp`
widening is claimed. Opera computed floors: ephemeral 84, persistent 94; Opera
Android 68/74. Chrome 102–107 persistence is unverified: presence detection alone
does not certify the older asynchronous handle methods.

Bindings use MDN BCD 8.1.1 (retrieved 2026-09-28), prior pinned research and the
ES2022 shipped-bundle guard. Shipped `toSorted`/`findLast` uses were rewritten;
`pnpm check:es-floor` rejects newer builtin callsites/syntax (including `Symbol.dispose`,
`Symbol.asyncDispose`, `Promise.withResolvers`, and `AbortSignal.any`). The guard's named
exemptions distinguish Monaco/TypeScript own methods, the load-time primordial seed site in
`packages/io/src/primordials/node-primordials.ts`, the owned-worker global installer site in
`packages/runtime-js/src/internal/symbol-dispose-polyfill.ts`, and two declared third-party ceilings below.

### Declared Chromium 108 floor ceilings

- **Guest `Symbol.dispose` / `Symbol.asyncDispose` (✅ owned Node workers and QuickJS contexts).**
  Before guest modules, kernel Node workers, the no-COI owner and children, and SDK/REPL workers
  fill missing keys with the primordials' `Symbol.for('nodejs.dispose')` / `Symbol.for('nodejs.asyncDispose')`
  (Node 20.19, all descriptor flags false). They preserve native keys and preloaded symbols.
  On Chromium 108, lowered TypeScript 5.9 / esbuild 0.28 `using` disposes
  `fs.mkdtempDisposableSync()` and `events.addAbortListener()`, and `await using` disposes
  `fs.promises.mkdtempDisposable()` and `FileHandle`. QuickJS shares the keys
  [within the membrane's limits](modules.md#nodevm--engines--es2023-vs-v8-divergences).
  Rifty leaves page globals untouched. Direct page calls need the missing symbols supplied
  before loading rifty (native from Chromium 125 / 127 respectively).
- **Other Node 24 disposal APIs (❌).** The guest loader probe
  [disposal-family.cjs](../../../tests/browser-floor/fixtures/disposal-family.cjs) measured
  Chromium 108.0.5359.29 and 148.0.7778.96 before third-party polyfills. Intermediate
  versions were not measured.

  | API | 108 | 148 | Node 24.16 | Owner |
  |---|---|---|---|---|
  | `DisposableStack`, `AsyncDisposableStack`, `SuppressedError`, sync and async iterator disposers | absent | native | native | [engine intrinsics](../../backlog/runtime-js/explicit-resource-management-browser-intrinsics.md) |
  | Async disposer on `events.on()`, `Dir` iterator, `timers/promises.setInterval()`, Web `ReadableStream` iterator | absent | present | present | [engine intrinsics](../../backlog/runtime-js/explicit-resource-management-browser-intrinsics.md) |
  | Both disposers on `fs.Dir` itself | absent | absent | present | [Dir](../../backlog/runtime-js/fs-dir-disposal.md) |
  | Async disposer on guest `node:stream` Readable, Writable and Readable iterator | absent | absent | present | [stream wiring](../../backlog/runtime-js/stream-core-node-sources.md) |
  | `readline.Interface` async iterator | absent | absent | disposable | [readline](../../backlog/runtime-js/readline-interface-async-iterator.md) |
  | `fs.promises.watch()` | throws | throws | disposable iterator | [watch](../../backlog/runtime-js/fs-filehandle-named-gaps.md) |

  Missing methods read as `undefined`. Lowered `await using` on guest streams or on
  `events.on()` without iterator disposal throws `TypeError: Object not disposable`.
  The separate `@riftydev/io` Node stream core has async disposers. `fs.promises.watch`
  throws `NotImplementedError`.
- **Playground AI panel `@earendil-works/pi-ai@1.6.0` (⚠️, Chromium < 116):** `Models.refresh()`
  rejects with `TypeError: AbortSignal.any is not a function` (`AbortSignal.any` landed in
  Chromium 116); pinned to exact package/version/bundle/line in `tools/checks/es-floor-third-party.mjs`
  ([ceiling](../../backlog/playground/pi-ai-abortsignal-any-chromium108.md)).
- **QuickJS VM `quickjs-emscripten-core@0.32.0` (⚠️, Chromium < 125):** `UsingDisposable.prototype`
  and `ContextMemory.prototype` receive an own string-keyed `"undefined"` method from bare
  `[Symbol.dispose]()` (`UsingDisposable` also wires `Symbol.for('Symbol.dispose')`); pinned to
  exact package/version/bundle/sites in `tools/checks/es-floor-third-party.mjs`
  ([ceiling](../../backlog/runtime-js/quickjs-emscripten-symbol-dispose-chromium108.md)).
- **Blocking Chromium 108 worker-realm lane:** `browser-floor-chromium` (`tests/browser-floor/`,
  run locally with `pnpm test:browser-floor`) runs on real Playwright 1.28.1 `chromium-1033`
  (Chromium 108.0.5359.29) in `merge_group` and gates `CI gate`. It covers worker-realm runtime
  bundles (`fs`, `events`, primordials, stream core, `installNodeRuntime`, `worker-entry`,
  `no-coi-toolchain-owner`, `no-coi-child-worker`) and verifies that loading `@riftydev/sdk` in the
  page realm leaves `Symbol.dispose` / `Symbol.asyncDispose` undefined.

## Executed observations

Historical raw artifacts remain dated, not retroactively greened by a later fix:

| Run | Engine/build | Result and limits |
|---|---|---|
| 2026-09-16, three-engine no-COI command | Chromium 148.0.7778.96 | ✅148, 100/100 |
| Same run | Firefox 150 | ✅150 behavior; 99/100, remaining failure was a Chromium-version assertion in the test |
| Same run, ephemeral Playwright context | WebKit 26.4 | ⚠26.4, 41/100; storage root unavailable, required-mode storage failure misreported as worker NotImplementedError; two spec waits; no Safari claim |
| Same run, persistent context reruns | WebKit 26.4 | ✅26.4 for replica-storage and exact-byte reload only; full lane unproven by these two flows |

Raw historical commands/results:
[no-COI evidence](../../backlog/playground/reference/no-coi-lane-firefox-webkit-evidence.md).
Current cross-engine commands, build IDs, failure classes and native API probes:
[cross-engine evidence](../../backlog/playground/reference/browser-floor-cross-engine-evidence.md).
Storage fault RED/GREEN:
[admission evidence](../../backlog/vfs/reference/browser-support-storage-evidence.md).

Named manual [CI run 36356372850](https://github.com/rifty-labs/rifty/actions/runs/36356372850),
2026-09-28 local date, source850eeee26, Playwright1.60.0 on Ubuntu:

| Non-COI engine/build | Result | Classification |
|---|---|---|
| Chromium148.0.7778.96 | ✅148 · 110/110 | full lane passed |
| Firefox150.0.2 | ✅150 behavior · 109/110 | delayed-rival test expects a race after admission but it fires before admission under CI; recorded test-infra; local case passed |
| WebKit26.4 (Linux) | ⚠26.4 · 40/110 | 66 missing-OPFS/downstream fixture failures, 1 credentialless COI assertion, 1 absent route barrier, 2 replacement/restart ENOENT findings |

Same named run, COI suite:

| Engine/build | Result | Classification |
|---|---|---|
| Chromium148.0.7778.96 | ✅148 · 197 passed, 4 existing skips | skips: retired dev-HMR, opt-in HMR/manual-install, existing mouse-reporting gap |
| WebKit26.4 Linux | ❌ COI · 0 passed, 12 failed, 185 not run after failure limit, 4 declared skips | all 36 attempts: host reports cross-origin isolation inactive; `credentialless` capability-missing, downstream launcher waits |
| Firefox150.0.2 | ⚠150 · 0 passed, 12 failed, 185 not run after failure limit, 4 declared skips | all 36 attempts remain at `Booting rifty`; engine boot-stall, root cause unisolated; not classified as missing API |

The delayed-rival fixture was subsequently repaired with an entry-admission marker;
its expected ownership assertion remains. Exact CI failure reproduced under a1s RPC
delay, repaired scenario and sibling cases passed in Chromium/Firefox. Historical
109/110 above is unchanged. [Repair proof](../../backlog/playground/reference/pr362-resident-rival-ordering-evidence.md).
Firefox COI [boot-stall finding](../../backlog/playground/firefox-coi-playground-boot-stall.md)
retains the unknown cause; no product repair or COEP change is included.

Linux WebKit lacks `navigator.storage`/`FileSystemFileHandle` in this build even in
a persistent context. macOS26.4 native OPFS and exact-byte reload passed; platforms
are not interchangeable. macOS support-probe handle transfer separately throws
`DataCloneError` (direct Window→Worker `postMessage(directory)` probe); this does
not establish that worker-local OPFS is absent. Details and findings: cross-engine evidence above.

Current Chromium148 manual protocol passed install/build/flush/reload/exact-byte
reopen/rebuild: [composed report on clean ef446585d](../../backlog/distribution/reference/browser-manual-chromium-final.json).
macOS WebKit26.4 runs the same complete sequence successfully, but the support probe
fails its handle-clone boundary; [overall report stays fail](../../backlog/distribution/reference/browser-manual-webkit-final.json).
Floor command: `node tools/floor-lane/run.mjs --engine chromium|firefox|webkit` against
the headerless host. [Chrome108 finding](../../backlog/runtime-js/chromium108-sdk-sync-wasm-import.md),
[Firefox114 beta finding](../../backlog/vfs/firefox114-beta-reopen-missing-bytes.md),
[WebKit26 launch artifact](../../backlog/toolchain-build/reference/webkit260-floor-harness.json).

Floor builds and manual hardware rows: A floor
harness failure stays `❓`, never a product `❌`. Firefox's pinned available
114.0b3 is a beta; it cannot certify stable Firefox 114.

| Floor / real hardware | Dated observation | Storage / memory / eviction |
|---|---|---|
| Chromium 108.0.5359.29 | ❌ 2026-09-28: SDK import throws on main-thread sync WASM >4KB; ⚠ 2026-11-26 (COI browser-unit lane, not the floor lane): owner boots with #470; 373/424 passed | SDK: no boot; Workbench: OPFS durable on the default namespace, a space-padded namespace refused (`Name is not allowed.`) |
| Firefox 114.0b3 beta (UA114.0) | ❌ 2026-09-28: install/build/flush pass, saved source ENOENT after reload | OPFS selected both boots; namespace unchanged; stable114 still uncharacterized |
| WebKit 26.0, macOS26.6 | ❓ 2026-09-28: pinned runner fails `Playwright.setDownloadBehavior`: no default context | harness cannot launch; not a product failure or Safari result |
| Safari26.6.2 macOS, real device | ⚠26.6.2 · 2026-09-28: native Safari WebDriver; support probe DataCloneError, all ten subsequent SDK steps pass | quota82,463,372,084 B; usage37,721,687 B; memory/eviction unknown |
| Safari iOS, real device | ❓ 2026-09-28: real-device WebDriver session refused; device readiness unresolved | estimate + steps absent; memory/eviction unobserved |
| Yandex26.8.0.0 / Chromium150, macOSarm64 | ✅ 2026-09-28: actual installed browser, isolated headless profile; all protocol steps passed | quota10,767,150,993 B; usage29,732,753 B; memory/eviction unknown |

[Native Yandex report](../../backlog/distribution/reference/browser-manual-yandex-native.json),
clean a57da96b8: `node tools/floor-lane/run.mjs --current --executable-path
/Applications/Yandex.app/Contents/MacOS/Yandex --url http://127.0.0.1:5611/browser-support.html`.
This measures that desktop build/profile, not all Yandex versions or mobile devices.
[Native Safari report](../../backlog/distribution/reference/browser-manual-safari-native.json):
after the user enabled Remote Automation, real Safari26.6.2 completed boot, seed,
install, build, flush, reload, exact saved-byte readback, reopen and rebuild.
The required-persistence support probe alone fails with the already recorded
`DataCloneError`; the overall result stays fail. WebDriver isolates its profile;
post-session retention and seven-day eviction are unmeasured.
[Reproducer](../../backlog/distribution/reference/native-safari-webdriver-run.mjs)
uses the same page and real button click. Start the host on5611 and `safaridriver -p5615`,
then run the script with Node. The earlier
[disabled-driver response](../../backlog/distribution/reference/browser-manual-safari-driver-unavailable.json)
remains history. [Real-iOS admission](../../backlog/distribution/reference/browser-manual-ios-admission.json)
requested `safari:useSimulator:false`; no session was created, so no iOS product
claim is made. Physical iOS execution was excluded from this delivery by the user
on 2026-09-28; the row remains unmeasured. Simulator evidence, if added, is separate
and does not certify device memory, quota or eviction. This Mac currently has
Command Line Tools only: `xcrun simctl list devices available` fails because
`simctl` is absent; no simulator result is claimed.

Use the [one-URL protocol](../../../tools/floor-lane/README.md). One report includes
support, boot, install, build, reload, exact persisted bytes, reopen and rebuild.
`browser-floor.yml` and `ci-cross-browser.yml` run only on manual dispatch; copy their
run ID + build + classified result here. A successful job alone is not evidence:
record-only jobs deliberately retain failing reports.

## Cut-offs unrelated to version

| Constraint | Consequence / evidence |
|---|---|
| Secure context | HTTPS or loopback required for storage, crypto, SW. LAN HTTP is insufficient. |
| CSP | Runtime loader needs eval in its Worker response policy. Chromium 148 / Firefox 150 / WebKit 26.4 probes: document `script-src 'self'` does not prohibit eval in an external module Worker; worker response CSP does (`EvalError`). Inline/blob workers and actual deployment policy still require a host probe. |
| Private / partitioned storage | OPFS may be absent or deny root access, notably Firefox private mode. Required persistence rejects with native storage cause; preferred reports memory fallback. Profile/embedding policy matters. |
| Safari Lockdown | Web Locks may be unavailable; computed version alone cannot admit the host. Not executed on a real Lockdown device. |
| Quota / eviction | Storage estimate is diagnostic, not a reservation or durability guarantee. ITP/OS/manual cleanup can remove data. Revisit the same origin/profile after seven days; no observed eviction guarantee. |
| Mobile memory | ❓ build peak and OS tab termination unmeasured. Page JS heap is not total resident memory; record device/OS observation. |
| Transferable ReadableStream | Chrome 89 / Firefox 103 / Safari 16.4 computed fast-path floors. Existing body-transport buffering fallback; this does not raise the table's floor. |
| OPFS contention | Persistent-context probe: Chromium/Firefox `NoModificationAllowedError`; WebKit 26.4 `InvalidStateError`. Retry policy difference recorded in backlog; no blanket WebKit persistence guarantee. |

## Traffic estimate, 2026-09-28

caniuse-lite **1.0.30001810**, BCD **8.1.1**. Numerator = all version buckets at or
above the stated computed floors; denominator = **all tracked traffic**, not a
`browserslist defaults`/admitted-client subset. Range bucket counts only if its
lower endpoint meets the floor. Unsupported/unmapped agents stay in the denominator.
COI excludes Safari/iOS and requires Firefox 145. This is API eligibility, not device
success probability; CSP, memory/private mode and product reds are not measured by usage weights.

| Mode / persistence | Global numerator / tracked | % tracked | RU numerator / tracked | % tracked |
|---|---|---|---|---|
| Non-COI / ephemeral | 94.166 / 96.688 | 97.39% | 43.688 / 66.658 | 65.54% |
| Non-COI / persistent | 89.841 / 96.688 | 92.92% | 40.558 / 66.658 | 60.84% |
| COI / ephemeral | 77.205 / 96.688 | 79.85% | 36.016 / 66.658 | 54.03% |
| COI / persistent | 76.654 / 96.688 | 79.28% | 34.476 / 66.658 | 51.72% |

Numerators retain caniuse's original percentage-point weights; ratios normalize only
the explicitly shown tracked sums. **RU coverage gap:** just 66.658 points tracked;
Yandex is absent, not added to Chrome. Global tracked sum is 96.688. Chrome Android
and Firefox Android are single current-version buckets, so older mobile versions are
not resolved; no measured-device precision is implied. Yandex's Chromium base cannot
be used to invent its traffic version distribution.

[Reproducible computation](../../backlog/distribution/reference/browser-floor-share.cjs)
and [frozen output](../../backlog/distribution/reference/browser-floor-share.json).
Install data separately (`npm install --prefix /tmp/browser-data --ignore-scripts
caniuse-lite@1.0.30001810 @mdn/browser-compat-data@8.1.1`), then pass its `node_modules`
path to the script. Matrix itself remains hand-maintained.

StatCounter cross-check in the [dated research](../../backlog/distribution/reference/browsers-compat-matrix-evidence.md),
August 2026: Yandex 26.26% RU all-platform traffic versus 0.28% global; Chrome
51.56% RU / 69.28% global. Different source/population, not a correction factor.
The research's 96.7%/97.8% ratios used an external host's admitted browserslist;
they are not this table's denominator or rifty's device coverage.
