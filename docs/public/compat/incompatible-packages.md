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
| `@esbuild/<platform>` | esbuild's native platform binaries. | ⏭️ substituted: COI installs the requested upstream `esbuild-wasm` version and delegates its stock Node API/bin. Verified 0.21.5/0.25.12/0.28.2; other versions ⚠️ not verified. No-COI uses upstream 0.28.0 through SW children; exact admission and the facade `esbuild.cli` gap remain. No preview1 alias. Vite 8 uses oxc/Rolldown. |
| `lightningcss-<platform>` | lightningcss's native bindings. | ⏭️ substituted by upstream `lightningcss-wasm` (COI: the requested version; no-COI: exact 1.32.0), see [lightningcss.md](./lightningcss.md). COI runs only twins in the internals shim's proven range `^1.32.0`; outside it `NotImplementedError('shadow-registry.lightningcss@<version>')`. A lock pinning an older lightningcss: `npm install lightningcss` re-resolves the declared range; a range that does not reach 1.32.0: `npm install lightningcss@^1.32.0`. |
| `@rollup/rollup-<platform>` | rollup's optional native binaries. | ⏭️ skipped. ⚠️ ceiling: rifty-patched bytes, `rollup ^4` only. The installer patches `rollup/dist/native.js` at install time to the real `@rollup/wasm-node` parser, co-installed in version lockstep (ADR-0188). Vite 8 parses via `rolldown/parseAst`, not rollup — no rollup shim in a Vite 8 tree. |
| `@rolldown/binding-<platform>` | Rolldown's native platform bindings. | ⏭️ skipped for native platforms; `@rolldown/binding-wasm32-wasi` installs and is wired through `node:wasi` + kernel-backed `worker_threads`; full createServer/transform proof requires a SAB + kernel-worker browser harness. ⚠️ ceiling: proven in the Vite 8.0.16 closure (`@emnapi/core@1.10.0` backport, `@napi-rs/wasm-runtime@1.1.6` override) and the Vite 8.4.1 closure (binding 1.3.4, its runtime bundled; the product default since 2026-12-09). |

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
