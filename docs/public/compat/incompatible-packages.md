# Incompatible packages

rifty runs **JavaScript + WASI WebAssembly only**. It can never load native
`.node` addons (node-gyp) or execute native compiled binaries (ELF / Mach-O /
PE). This is a fundamental limit of the architecture, not a bug — see
`CLAUDE.md` non-goals and D-005 (`docs/adr/npm-client/0006-shadow-registry.md`).

## What the installer does (ADR-0051)

At resolve time, `@riftydev/npm-client`'s installer flags a package as
native-incompatible when its manifest pins a **`cpu`** constraint to a non-empty
set that excludes the WebAssembly targets rifty can execute (`wasm`, `wasm32`)
— the reliable marker of a compiled native artifact. (`os`-only is *not* a
trigger: many pure-JS packages pin `os` for soft warnings, and `cpu`-less
natives are rare.)

- **Required** native dep (or a native top-level request) → the install
  **aborts** with `ENATIVEUNSUPPORTED` (`err.code`), carrying `packageName`,
  `version`, `reason`, and `platform: { os, cpu }`.
- **Optional** native dep (`optionalDependencies`) → **skipped with a warning**,
  matching npm's non-fatal-optional contract. This is why esbuild's `@esbuild/*`
  platform binaries (optional) are skipped and Vite still installs.
- A package with a **shadow-registry substitution** (a user `overrides` value
  naming a package, or the builtin recipe table, D-005) is materialized from
  its exact synthetic or registry-backed recipe *before* the check, so it
  never trips. A user override npm reads as a version/range (`"pkg": "1.2.3"`,
  `"pkg": "^1"`, `latest`) is the dependency's spec, not a substitution: the
  check and the builtin recipes apply as for a declared `pkg@1.2.3` (ADR-0451). Baked
  substitutions are **never silent**: the install output names the shadow
  registry for every materialization
  (ADR-0188). An installed version outside a shim's proven range fails loudly
  with `NotImplementedError('shadow-registry.<pkg>@<version>')` — a stale shim
  is never applied silently.

## Known native-incompatible packages

| Package | Why | rifty status |
|---|---|---|
| `opencode-ai` | Distributed as a native binary (`bin: opencode.exe`, `os`/`cpu`, platform-binary optional deps). | ❌ `ENATIVEUNSUPPORTED` — cannot run; no JS port. |
| `better-sqlite3` | node-gyp native addon. | ❌ — use `sql.js` / `@sqlite.org/sqlite-wasm` via an `override` (D-005). |
| `bcrypt` | Native addon. | ❌ the baked substitution resolves `bcryptjs@3.0.3` but fails the install: `npm install bcrypt` → `install failed: Installed package bcrypt has no top-level lock version` (the substitute is not placed at the requested name). Install `bcryptjs` directly. `backlog/npm-client/bcrypt-substitution-install` |
| `fsevents` | macOS-only native; always an `optionalDependency`. | ⏭️ skipped with warning (non-fatal). |
| `@esbuild/<platform>` | esbuild's native platform binaries. | ⏭️ substituted: COI installs the requested upstream `esbuild-wasm` version and delegates its stock Node API/bin. Verified 0.21.5/0.25.12/0.28.2; other versions ⚠️ not verified. No-COI uses upstream 0.28.0 through SW children; exact admission and the facade `esbuild.cli` gap remain. No preview1 alias. Vite 8 uses oxc/Rolldown. Load-time twin catalogue (`@riftydev/shadow-registry/twins`): ⚠️ `esbuild` `>=0.21.5 <0.29.0` redirects `lib/main.js` and `bin/esbuild` to same-version `esbuild-wasm` on unmodified npm/pnpm trees (`require.resolve('esbuild')` returns the twin path; kernel-backed sync API throws `NotImplementedError('worker_threads.Worker.transferList.MessagePort')`; out-of-range/absent/drifted twins throw `NotImplementedError('twin-catalogue.esbuild@<ver>.{range,missing-twin,entry-drift}')`). |
| `lightningcss-<platform>` | lightningcss's native bindings. | ⏭️ substituted by upstream `lightningcss-wasm` (COI: the requested version; no-COI: exact 1.32.0), see [lightningcss.md](./lightningcss.md). COI runs only twins in the internals shim's proven range `^1.32.0`; outside it `NotImplementedError('shadow-registry.lightningcss@<version>')`. A lock pinning an older lightningcss: `npm install lightningcss` re-resolves the declared range; a range that does not reach 1.32.0: `npm install lightningcss@^1.32.0`. Load-time twin catalogue (`@riftydev/shadow-registry/twins`): ⚠️ `lightningcss` `^1.23.0` redirects `node/index.js` → `wasm-node.cjs` and `node/index.mjs` → `wasm-node.mjs` on same-version `lightningcss-wasm` (`require.resolve('lightningcss')` returns the twin path; inherits upstream `projectRoot` CSS-module hash ceiling; out-of-range/absent/drifted twins throw `NotImplementedError('twin-catalogue.lightningcss@<ver>.{range,missing-twin,entry-drift}')`). |
| `@rollup/rollup-<platform>` | rollup's optional native binaries. | ⏭️ skipped. ⚠️ ceiling: rifty-patched bytes, `rollup ^4` only (install-time shadow shim patches `rollup/dist/native.js` to `@rollup/wasm-node`, ADR-0188). Load-time twin catalogue (`@riftydev/shadow-registry/twins`): ⚠️ `rollup` `^4.2.0` redirects only `dist/native.js` to same-version `@rollup/wasm-node/dist/native.js` on unmodified npm/pnpm trees (pure-JS rollup files load untouched from the original tree; `require.resolve('rollup/dist/native.js')` returns the twin path; `<=4.1.6` refused as `twin-catalogue.rollup@<ver>.range`). Vite 8 parses via `rolldown/parseAst`, not rollup — no rollup shim in a Vite 8 tree. |
| `@rolldown/binding-<platform>` | Rolldown's native platform bindings. | ⏭️ skipped for native platforms; `@rolldown/binding-wasm32-wasi` installs automatically under `cpu=wasm32` (no load-time redirect/fallback hook needed) and runs through `node:wasi` + kernel-backed `worker_threads`. ⚠️ ceilings: requires `SharedArrayBuffer` (unavailable on no-COI, `backlog/npm-client/rolldown-wasm-shared-memory-ceiling`) and reserves 1 GiB initial shared linear memory per COI process (`initial: 16384` pages); also proven in the Vite 8.0.16 (`@emnapi/core@1.10.0` backport, `@napi-rs/wasm-runtime@1.1.6` override) and Vite 8.4.1 closures. |
| `@parcel/watcher` | Native filesystem watcher addon; `@parcel/watcher-wasm@2.6.0`/`2.5.6` fail on real Node 24 (`napi-wasm` `env.table`) and `2.5.1` hits `fs.watch.encoding:'buffer'` + extra `"update"` event. | ❌ no working wasm twin; excluded from load-time twin catalogue (`backlog/runtime-js/parcel-watcher-wasm-ceiling`). |

## Load-time twin substitution ceiling (disk-readers)

The caller opts a loader into `@riftydev/shadow-registry/twins` and supplies
`ensureTwin(name, version)` with preinstalled VFS roots. Separate loaders,
including child workers, need their own configuration. The originating
loader's `require`, `import`, `require.resolve`, `import.meta.resolve` and
`createRequire` use the real file's package manifest, including npm aliases
and pnpm links. Only redirected files resolve to twin paths. For example,
`require.resolve('rollup')` stays original and `rollup/dist/native.js` redirects.

- ⚠️ `node_modules`, `package-lock.json` and `pnpm-lock.yaml` stay unchanged.
  The project lock attests the installed packages. It supplies no integrity
  pin for twins supplied separately. The hook checks name, version and target
  file. The caller owns byte integrity. A wrong package or version gives
  `missing-twin`, a missing entry in the matching twin gives `entry-drift`.
- ⚠️ Supply a distinct immutable real root per twin package and version.
  Node and rifty cache loaded modules by filename. Fully invalidate the
  loader before repurposing a root.
- ⚠️ Rollup's WASM binding parses synchronously inside `parseAsync` and
  ignores its cancellation signal (checked at 4.64.5 and 4.70.1).
- ⚠️ Direct disk readers and bundler resolvers see the native wrapper.
  Vite starter builds matched Node hashes. The optimizeDeps probes compared lengths and markers.
  Inlined wrappers can fail at execution. Keep native dependencies external
  to route loads through the hook. See `backlog/runtime-js/load-time-substitution-disk-readers-ceiling`.
- ❌ pnpm shell launchers fail before the Node target (`runtime-js.bin-launcher`,
  `backlog/shell/shell-script-support-surface`). A Node bin target can redirect.
- ❌ Vite 8.4.2 `build().then(...)` without await exited 0 with no files in
  the npm kernel Worker probe. Awaited builds matched Node on both layouts
  (`backlog/runtime-js/vite8-unawaited-build-exits`).
- ⚠️ Lightning CSS 1.33.0 WASM adds a default initializer in CJS and ESM.
  Native Node exposes only named bindings. Use the named `transform` export.
  Selecting `css.default || css` on the twin loses `.transform`.
- ⚠️ esbuild's sync API was tested in kernel Workers. Same-realm execution
  can block in `Atomics.wait` before an asynchronous worker can respond.

## Escape hatch

If a package is flagged but you have a pure-JS/WASM replacement, add an npm
`overrides` entry in your `package.json` (or, for broadly-useful cases, a baked
entry in `@riftydev/shadow-registry`):

```json
{ "overrides": { "better-sqlite3": "sql.js" } }
```

A self-map (`"pkg": "pkg"`, or rifty's `"pkg": "pkg@1.2.3"`) bypasses the check
if you're certain a `cpu`-pinned package is actually pure-JS (rare); npm's own
version spelling (`"pkg": "1.2.3"`) does not. See `docs/adr/npm-client/0051-native-dependency-install-policy.md`.
