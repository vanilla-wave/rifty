# Architecture Decision Records

ADRs are immutable while active, except dated lines under `## Decisions` / `§Corrections` that add or correct a decision on the seam the ADR owns. An ADR whose every decision is overturned is REMOVED (git keeps history) and listed under [Superseded (removed)](#superseded-removed), the successor naming the overturned decisions; when only some decisions (or a single *wrong/evolved clause*) are overtaken, the ADR stays active with a dated note listed in [Corrections (active)](#corrections-active) — never a silent edit, never a remove of the still-active remainder. New decisions get new ADRs via `pnpm adr:new <area> "Title"`.

## Index

### vfs

| # | Title |
|---|---|
| 0014 | `getFsVfs()` and `syncMirror()` share one backing tree |
| 0020 | `Vfs.openReadable()` for true `createReadStream` |
| 0029 | `utimes` on the `FsSync` interface |
| 0037 | Unified sync VFS contract |
| 0041 | `FsSync.readdirSync` returns `VfsDirent[]` and `Vfs.utimes` symmetry |
| 0072 | OPFS sync content cache + async write-through |
| 0090 | VFS sync `copyFileSync`/`cpSync`/`renameSync` primitives for shell `cp`/`mv` |
| 0199 | VFS path contract: absolute-only, loud rejection of relative inputs |
| 0276 | Semantic VFS replacements use applied owner evidence |
| 0358 | Bounded per-path parallel OPFS write-through drain with ancestor fencing and stamp barrier |
| 0372 | Dedicated-Worker sync capability selects OPFS without COI |
| 0393 | Single-pass honest OPFS preload |
| 0402 | Mount Workbench namespaces through one captured OPFS root |
| 0406 | Refuse unavailable OPFS cache bytes |
| 0411 | Preserve acquired-tree preload failures in Workbench storage selection |
| 0425 | Persist Workbench trees as validated OPFS segments |
| 0428 | Wait for native replica ownership before replay |
| 0429 | Preserve subtree failure scope and native reader lifetimes |
| 0476 | OPFS admission and structured storage startup failures |
| 0576 | FsSync positional read and write by range |
| 0596 | Symbolic links and permission bits in the VFS |

### kernel

| # | Title |
|---|---|
| 0011 | Sync IPC via SharedArrayBuffer + Atomics; Worker-as-process model |
| 0012 | `@riftydev/io` owns shared primitives; `@riftydev/kernel` owns processes |
| 0019 | `cwd` lives in `kernel.ProcessRecord` |
| 0039 | Lift Node-API knowledge from kernel to runtime-js |
| 0144 | Kernel server-process model: persistent worker processes (serve) replacing the keep-alive hack |
| 0326 | Federated Worker child tree with separate public IPC and private control |
| 0331 | SyncRpc v3 owns one live exchange through reply consumption |
| 0333 | Descendant settlement barrier preserves recursive teardown ordering |
| 0340 | Sequenced worker stdio reconstructs cross-port write order |
| 0347 | Idempotent process-manager kill during settlement |
| 0351 | Async pre-entry readiness gates worker entry |
| 0366 | Binary request frames for hot fs sync-RPC |
| 0542 | Share worker stdin between synchronous descriptors and streams |
| 0548 | Ending realms leave nested Workers to the context-destruction cascade |

### runtime-js

| # | Title |
|---|---|
| 0004 | Module loader — hybrid `es-module-lexer` + own resolver |
| 0009 | AST-based ESM transform |
| 0018 | Expanded `@riftydev/runtime-js` public surface via subpath exports |
| 0026 | `process.platform` / `process.arch` report honest values |
| 0030 | Buffer extends Uint8Array (real subclass, Symbol.species) |
| 0034 | `@riftydev/io` streams — Node-contract restoration |
| 0035 | Builtin registry in `@riftydev/io` |
| 0050 | No-symlink `fs.realpath`/`fs.lstat` semantics |
| 0052 | TS-on-import transform hook on `ModuleLoaderOptions` |
| 0053 | `.ts`/`.tsx` as first-class resolvable + ESM module extensions |
| 0066 | tsconfig-style path aliases via an explicit `paths` resolver option |
| 0067 | text-asset imports (`.txt` / `.sql` / `.md` / `.prompt` → file contents) |
| 0068 | `with { type: "file" }` file-loader import attribute (asset → path) |
| 0069 | `Readable.setEncoding(encoding)` — emit decoded strings |
| 0136 | Transformed-module stack remapping via scoped prepareStackTrace |
| 0170 | Auto-discover tsconfig path aliases in runtime loader |
| 0142 | node:vm dual-engine — QuickJS real realm default, hardened-rewrite loud opt-in |
| 0152 | Child realm event-loop drain + loud-fail exit contract |
| 0153 | node:constants hybrid faithful static data syscall boundary gap |
| 0158 | Count detached fetch in child-realm event-loop keepalive |
| 0159 | node:zlib web-compression-backed async subset |
| 0162 | Vite 8 Rolldown WASI browser-boot runtime surface |
| 0171 | Function constructor dynamic import routing |
| 0178 | node:zlib gzip Transform stream subset |
| 0200 | Persistent ESM transform cache across dev-server child boots |
| 0237 | Readable owns read-hook dispatch and demand latch |
| 0238 | Readable.from defaults to object mode |
| 0239 | fromWeb arguments have one staged validation owner |
| 0240 | Writable completion separates internal and public phases |
| 0267 | Entry-scoped host bootstrap metadata for recursive Node workers |
| 0270 | worker_threads.Worker parent events are EventEmitter-only |
| 0272 | Late typed process terminal bootstrap |
| 0294 | Node-compatible require.extensions suffix dispatch |
| 0324 | Callable EventEmitter constructor over one listener state |
| 0325 | CJS module records own Node metadata and lifecycle |
| 0334 | One-shot Node process adoption across bundle boundaries |
| 0339 | Node eval script launch over node-entry v3 |
| 0342 | Release pending eval drain ownership when server branch wins |
| 0345 | Expose exact Node 24.0.0 process.release identity |
| 0348 | Synchronous require(ESM) on Node 24 |
| 0350 | Buffer.from ArrayBufferLike aliases backing storage |
| 0352 | Realm-wide QuickJS preload uses host-published WASM |
| 0353 | Callable Node stream constructors preserve legacy initialization |
| 0365 | Single-hop small-file sync-RPC reads |
| 0380 | Lazy eval compiler and explicit loader paths |
| 0381 | Browser scoped eval compiler distribution |
| 0382 | Preserve tsconfig discovery through explicit compiler preload |
| 0383 | No COI VM default and preboot worker selection |
| 0385 | Keep one foreground drain across HTTP server close |
| 0422 | Retire callbacks with completed command invocations |
| 0443 | Named-loud builtin members for linked, unsuppliable Node edges |
| 0444 | Check runtime global-write keys at Node's key coercion |
| 0445 | Dispatch Node process lifecycle events before terminal handling |
| 0446 | Count live `worker_threads` Workers in child-realm keepalive |
| 0447 | Count referenced MessagePorts in child-realm keepalive |
| 0448 | Carry advanced fork IPC as a native structured clone |
| 0449 | Carry Node startup options on fork and Worker launches; expose Worker stdio streams |
| 0450 | Project vm script offsets through one owned stack hook |
| 0458 | Read the realm-bound `node:process` registry entry uncached in io |
| 0464 | Named-loud members for charted unclaimed-mode ceilings |
| 0480 | Refuse advanced IPC view constructor accessors |
| 0470 | Preserve native WebAssembly in no-COI guests |
| 0529 | Count host-task-async Node-surface requests in child-realm keepalive |
| 0539 | Serve no-COI child filesystem calls through Service Worker |
| 0540 | [Expose virtual filesystem Stats metadata for stock Node guests](runtime-js/0540-expose-virtual-filesystem-stats-metadata-for-stock-node-guests.md) |
| 0541 | Run Node Fetch classes over the browser I/O boundary |
| 0544 | Initialize redirected stdout lazily through Node filesystem writes |
| 0571 | Prove node file entry and fatal report parity against live Node, Node's report in the isolate guest only |
| 0573 | Compute node:zlib with a wasm build of Node's own deps/zlib on every host |
| 0574 | Generate legacy node:url and node:querystring from pinned Node sources |
| 0575 | Stream core and fs streams are Node v24.16.0's own sources |
| 0580 | node:events is Node v24.16.0's lib/events.js, generated with keepNames, on every host |
| 0581 | One realm owner of Error.prepareStackTrace: Node's default hook and one kIsNodeError per realm |
| 0590 | Node's own URL over a wasm build of Node's deps/ada in the isolate guest |
| 0593 | Deep equality is Node's own internal/util/comparisons |
| 0594 | An import job holds the event loop only through its host work; a drained loop ends an unsettled ES module entry as Node |
| 0595 | child_process commands run by the host's executor |
| 0601 | Report guest architecture as wasm32 |

### runtime-wasi

| # | Title |
|---|---|
| 0038 | WasiProcessHandle — kernel adapter for WASI guests |
| 0049 | WASI `cwd` option + `AT_FDCWD` and directory-open semantics |
| 0172 | Side-effect-free WASI runner subpath |
| 0193 | runWasi accepts a precompiled WebAssembly.Module |
| 0316 | Retire the vendored esbuild WASI consumer after registry cutover |
| 0589 | Byte stdio option for WASI guests |

### net

| # | Title |
|---|---|
| 0010 | `node:https` registered as a loud-throw stub |
| 0017 | `@riftydev/net` scope statement and streaming rewrite deferral |
| 0054 | Effect `@effect/platform-node` consumes rifty `node:http` AS-IS via additive shape-widening |
| 0065 | `node:sqlite` `DatabaseSync` WASM shim — sql.js, in-memory-first (P2 boot prerequisite) |
| 0147 | Default cross-realm WebSocket bridge |
| 0151 | HTTP WebSocket upgrade over bridge |
| 0154 | HTTP stream interop and drain contract |
| 0180 | Cross-realm http.request loopback via the preview broker |
| 0181 | Client node:https request and get over browser fetch |
| 0186 | Cross-realm EADDRINUSE via per-port bind-claim broadcast |
| 0189 | Preview loopback WebSocket bridge |
| 0315 | Report the effective virtual server address |
| 0354 | Preview WebSocket browser Origin propagation |

### service-worker

| # | Title |
|---|---|
| 0002 | Cross-origin isolation is mandatory |
| 0016 | Service Worker source-of-truth lives in `@riftydev/service-worker` |
| 0097 | Preview frame port context routes root-relative requests |
| 0123 | Port-aware preview owner routing |
| 0125 | Preview owner binding — async resolution, ready-window preference, clientId sentinels |
| 0160 | Window owner ports and anti-hijack ready-frame routing |
| 0265 | Owner-correlated preview readiness by PTY run |
| 0271 | Correlated service-worker control proofs fence Workbench preview revocation |
| 0409 | Capture one preview prefix in static service worker configuration |

### npm-client

| # | Title |
|---|---|
| 0005 | Dev proxy for npm registry via Vite |
| 0006 | Shadow registry — layered strategy with ecosystem leverage |
| 0015 | Shadow-registry consolidation under `tools/shadow-registry/` |
| 0021 | Integration tests must use real `npm install` |
| 0023 | Lockfile reuse on subsequent `install()` |
| 0027 | Per-file shim overlays live in the consuming adapter |
| 0042 | M11 nested install — first-wins flat + nest-on-conflict |
| 0051 | Native-dependency install policy — loud `ENATIVEUNSUPPORTED`, optional natives skipped |
| 0134 | install() per-package progress hook (onPackage) |
| 0156 | Typed browser shim registry and wasm32 native policy |
| 0163 | Yandex Cloud streaming npm-registry proxy |
| 0175 | Bounded-concurrency packument prefetch in npm install |
| 0176 | Cache headers for npm registry proxy |
| 0182 | Eddy opt-in fast-install resolver |
| 0188 | Install-time shadow internals shims with companion pins and substitution provenance |
| 0194 | eddy v1.2 — stateless bundle store, shared resolve caches, learned pins |
| 0195 | Eddy wire protocol v1.1 — GET-by-hash, CORS-simple POST, streaming client, prefetch seam |
| 0201 | Bounded-fetch chokepoint: no-progress stall bounds on all npm-client fetches |
| 0258 | Structured install acquisition provenance |
| 0283 | Canonical package manifest serialization |
| 0303 | Direct roots reserve flat slots before transitive placement |
| 0309 | One package-tree authority for install-tree lifecycle |
| 0314 | Cancellable package acquisition |
| 0343 | Auto-injected companions do not claim package bins without ordinary demand |
| 0344 | Exact Sass twin exposes named positive surfaces; gaps require observed unsupported behavior |
| 0361 | Lock replay admits the attested recipe pin; request admission unchanged |
| 0363 | Eddy memory envelope and fail-fast admission |
| 0364 | One npm package-bin normalization authority follows active npm package-json semantics |
| 0371 | Registry twins carry substituted runtime bytes in the installed tree |
| 0384 | Registry ownership of bundled guest-package adaptations |
| 0399 | Preserve declared companion policy through retained-lock acquisition |
| 0435 | Follow npm tar root stripping for materialized installs |
| 0451 | User override values follow npm's version/range reading |
| 0504 | Preserve named install intent and optional resolution outcomes |
| 0526 | Separate npm alias placement from registry identity |
| 0527 | Retain npm alias source identity until named install |
| 0528 | Netlify proxy rewrite serves the production npm-registry route |
| 0530 | Installed Vite CLI runs upstream bytes; trackKeepalivePromise removed |
| 0533 | Vite runs upstream bytes at every project root; root policies removed |
| 0534 | napi-rs packages launch with NAPI_RS_FORCE_WASI=1 |
| 0543 | Resolve COI esbuild ranges to unmodified upstream Node twins |

### playground

| # | Title |
|---|---|
| 0003 | Playground UI on SolidJS, isolated from core |
| 0007 | Chrome-first with cross-browser infrastructure from M0 |
| 0073 | Playground UX overhaul — preset gallery, design system, production worker bundling, honest preview status |
| 0075 | Playground VSCode-style shell — bottom console panel, resizable/collapsible splitters, VFS file explorer, multi-model editor tabs |
| 0076 | Cross-realm reverse VFS snapshot — explorer reflects the real-vite worker project; source files editable through the write port |
| 0077 | Real Vite preview renders — worker lifetime, log surfacing, and SW frame routing |
| 0078 | Generic ProjectSpec/Template runtime for the playground (Vite as the default template) |
| 0079 | Single generic project/template switcher; retire the header mode toggles |
| 0080 | Lazy `node_modules` remote-read protocol + async explorer path |
| 0095 | Dev-mode HMR routes through the cross-realm bridge (pluggable dev-server transport) |
| 0124 | Soft Panels visual redesign adopts the Gravity UI handoff |
| 0126 | Preview reloads are HMR-client-driven; snapshot-driven iframe reload removed |
| 0130 | Node-server project template runtime (Express + node:sqlite demo) |
| 0135 | Sandbox setup kinds: instant vs from-scratch |
| 0140 | JetBrains Mono throughout playground |
| 0145 | Real Vite module HMR (server.hmr.channels path superseded) |
| 0155 | Terminal node-file command: arbitrary-entry supervised child + multi-port preview |
| 0157 | Unified spec-seeded mutable Node process at pre-entry gated to Node workers |
| 0161 | Vite 8 disables HMR pending socket parity |
| 0165 | Multi-project management with durable scratch |
| 0173 | Vite 7 production build and preview |
| 0174 | Run vite through installed bin |
| 0184 | Hoist commit-refusal classifier to git facade |
| 0185 | Owner-backed SCM and file-manager bridges |
| 0243 | Visible Vite config ownership via durable root-local seed claim |
| 0261 | Root-bound serialized install trust claims and non-transferable claim ingress |
| 0281 | Cmd+S is a workspace durability barrier |
| 0285 | Expose one Workbench health and recovery authority |
| 0286 | Workspace archives round-trip observable Git and nested dot-rifty state |
| 0284 | Git status entries preserve per-path classification gaps |
| 0292 | Workbench authorities replace Solid orchestration core |
| 0293 | Tab-independent workspace admission UX |
| 0307 | Install trust is an install-protocol commit, not tree surveillance |
| 0317 | Vite 8 build and preview through installed CLI |
| 0327 | Installed nodemon owns the Workbench Node-server dev loop |
| 0329 | Authority-owned project Save rebinds exact installed-tree trust |
| 0336 | Exact Vite 8 projects pin the proven Rolldown WASI runtime |
| 0346 | Baked dependency snapshots carry replay tarball cache |
| 0349 | npm-owned dev-server project plan |
| 0355 | Webpack starter trusts the exact deployed hostname |
| 0359 | Durability-drain progress as a health-event kind on the workbench owner port |
| 0360 | Owner operation deadline is a host-configurable budget of durability-progress silence |
| 0407 | Retain orphan Scratch bytes in catalog transactions |
| 0413 | Expose project opening persistence through Workbench health |
| 0414 | Keep Scratch mutation policy in the companion |
| 0415 | Open saved projects independently of installation proof |
| 0416 | Optional Workbench SQLite deployment asset |
| 0427 | Lazy chat over the public Pi agent session |
| 0430 | Refresh clean editor captures from public owner writes |
| 0432 | Report excluded storage layouts through existing health and startup diagnostics |
| 0592 | Vite 8 default moves to 8.4.1; saved playground projects stay on 8.0.16, durable embedder projects mismatch |
| 0602 | Admit Workbench child processes without install stamp |

### toolchain-build

| # | Title |
|---|---|
| 0001 | Monorepo on pnpm workspaces |
| 0043 | Vite-in-Worker realm and cross-realm preview bridge |
| 0070 | npm publish — tsup build + dual (dev-src / publish-dist) exports |
| 0071 | Umbrella `@riftydev/sdk` package — one-install front door |
| 0131 | Public sandbox filesystem API for AI agents |
| 0132 | TS ESM parity uses full-transform Node reference |
| 0164 | Node 24 as the supported and parity-target version |
| 0166 | In-browser TS language service over VFS |
| 0177 | Workspace TypeScript is required for TS language service |
| 0196 | Browser-unit test lane is a thin Playwright harness on the playground dev server |
| 0226 | Upstream-derived Vite esbuild runtime over guest VFS |
| 0242 | Generated esbuild diagnostic provenance and target errno normalization |
| 0255 | Disposable worker realm for seeded-process parity cases |
| 0312 | Keep synchronous SHA-256 implementations layer-local |
| 0323 | Gate heavy PR tests on code-affecting changes |
| 0338 | TTY parity composes exact one-axis native resize traces |
| 0421 | Bind reusable package adapters to Node invocations |
| 0477 | Pinned browser floor proof runners |
| 0481 | Allow explicitly guarded Float16Array at the ES2022 floor |
| 0585 | Test-oracle ratchet: machine-dependent verdicts pinned, only shrink |
| 0586 | Gate lanes install from committed lockfiles; no stored registry answers |
| 0588 | Native merge queue: browser lanes once per merge candidate |

### protocol

| # | Title |
|---|---|
| 0031 | Every SW↔main wire frame carries `version`, receivers validate at decode |
| 0032 | SyncRpc protocol-version field in the SAB header |
| 0036 | Preview-protocol addressing in `@riftydev/io` |
| 0040 | SW frame and routing versions split |
| 0048 | Streaming cross-realm preview wire-frame |
| 0183 | Scoped cross-realm preview responders |

### perf

| # | Title |
|---|---|
| 0082 | Export `bytesToString` from `@riftydev/io` — drop the text-read full-buffer copy |
| 0083 | `FsSync.statSyncOrNull` — non-throwing stat collapses resolver double-probes |
| 0084 | SAB ring + SyncRpc v2 wire — `waitAsync` responder, zero-copy view, configurable capacity, binary frame |
| 0085 | `setImmediate` Map rep + check-phase drain-order contract |
| 0086 | Optional `dispatchStruct` on `CrossRealmPortHandler` |
| 0087 | Honest execSync-over-SAB COI-Worker e2e — public handler seams + SAB JSON-frame decode fix |

### shell

| # | Title |
|---|---|
| 0088 | Coreutils command-surface strategy — pure-JS builtins over VFS; busybox rejected, uutils/picomatch ADR-gated |
| 0089 | `CommandContext` gains optional stdin, isTTY/cols/rows, AbortSignal cancellation |
| 0091 | Rich token type (quote provenance) + single-segment glob expansion |
| 0093 | Shell-command parity harness — node:fs reuse + frozen GNU fixtures, no live host-spawn oracle |
| 0121 | Background jobs |
| 0137 | Shell PATH-style node_modules/.bin resolution + injected BinExecutor seam |
| 0143 | Bin/shell execution model: owner-worker vs SAB fs-proxy |
| 0146 | PTY channel and owner-resident shell — ADR-0143 P2 |
| 0148 | Unified workspace owner co-resident dev-server and single source of truth ADR-0143 P4 |
| 0150 | Supervised child processes over SAB sync-views (D P6) |
| 0167 | git capability over VFS via isomorphic-git |
| 0198 | Byte-transparent shell data plane; string display plane |
| 0256 | Owned abort settlement and asynchronous shell disposal |
| 0257 | Exact process exit through shell command results |
| 0330 | Lifecycle failures remain exceptional through Shell |
| 0357 | Git facade carries exact storage read failures; absence is proven, never inferred |
| 0362 | One command resolution authority across execution and owner-backed discovery |
| 0545 | Execute local npx binaries through the existing command resolver |

### terminal

| # | Title |
|---|---|
| 0094 | Terminal line-editor becomes cursor-aware — mid-line insert/delete, Home/End/Delete, Ctrl+A/Ctrl+E |
| 0096 | Terminal line-editor model |
| 0098 | Terminal options polish API |
| 0100 | Command block metadata substrate |
| 0104 | Host assistance seams |
| 0105 | xterm addons and escape policy |
| 0116 | Persisted terminal session state |
| 0120 | AI command suggestions |
| 0122 | Raw stdin and mouse reporting |
| 0225 | Cross-realm PTY resize control plane |
| 0230 | Owner PTY stdin pump for supervised Node children |
| 0264 | Owner-acknowledged idle PTY dimensions |
| 0431 | Present owned commands through the existing input lifetime |

### distribution

| # | Title |
|---|---|
| 0263 | Workbench Playground companion subpath |
| 0273 | Workbench files and documents handle contract |
| 0274 | Session-scoped opaque Workbench file versions |
| 0275 | Owner-applied project mutation stream |
| 0278 | Playground companion terminal state and preview registry |
| 0279 | Compact staged Playground catalog transactions |
| 0280 | Project-rooted terminal execution namespace |
| 0282 | Extraction-safe Playground host and session seams |
| 0311 | Registry-owned esbuild runtime removes the host asset URL |
| 0319 | Preserve admitted mutations across project close |
| 0341 | Project terminal runs expose authoritative shell status |
| 0375 | Generic no-COI toolchain authority |
| 0376 | No-COI toolchain operation lifecycle authority |
| 0377 | No-COI resident tool and restart lifecycle |
| 0378 | Causal resident port ownership |
| 0379 | Resident entry admission authority |
| 0386 | Publish deterministic dependency snapshot archives |
| 0387 | Expose caller-pinned dependency snapshot production |
| 0390 | Ship a copyable Workbench runtime asset closure |
| 0391 | Attest copyable runtime asset exceptions to the esbuild retirement gate |
| 0392 | Persisted no-COI warm activation and install-only durable equality |
| 0394 | Apply dependency snapshots through catalog transactions and saved-state policy |
| 0397 | Retire completed legacy migration receipts before catalog mutations |
| 0398 | Select registry-free snapshot acquisition through the existing package owner |
| 0410 | Configure existing Workbench operation deadlines end to end |
| 0412 | Publish prepared dependency snapshot payloads |
| 0417 | Open no-COI projects without installation status |
| 0418 | No-COI project files and invocation commands |
| 0419 | Configure no-COI sandbox worker startup |
| 0420 | Apply no-COI snapshots through the SDK |
| 0423 | Keep no-COI invocation settlement generic |
| 0424 | Headless Pi agent over public project hosts |
| 0426 | No-COI agent host and explicit resident exit |
| 0434 | Run a three-lane Pi benchmark with shared profile and native judges |
| 0436 | Publish agent with native custom stream transport |
| 0437 | Bounded Workbench browser prerequisite probes |
| 0438 | Require sandbox probe configuration and addressable checks |
| 0439 | Settle probe cleanup against the terminated Worker's OPFS lock |
| 0440 | Load pi project resources through rooted agent hosts |
| 0442 | Refuse pi-expandable commands inside agent session admission |
| 0466 | Restore native agent conversation history |
| 0469 | Browser support tiers and evidence legend |
| 0471 | Embedder model catalog and session model selection |
| 0472 | Measure catalog benchmarks with pinned pi event semantics |
| 0473 | Continue agent sessions with native retry and compaction |
| 0474 | Project native compaction history from session receipts |
| 0475 | Feed tool outcomes and shared workflow back to the model |
| 0478 | Compare fixed-config agent benchmark runs |
| 0479 | Scrub declared secrets at the provider ingress |
| 0482 | Shared durable agent conversation archive |
| 0483 | Text-only message content on OpenAI catalog entries |
| 0484 | Separate agent file and shell project policies |
| 0485 | Project agent events into a headless transcript |
| 0486 | Observable sandbox startup and snapshot lifecycle |
| 0487 | Connect agent npm installation to the sandbox registry |
| 0488 | Use npm semver subset rules for installed dependency saves |
| 0489 | Keep reference host deployment policy outside the SDK |
| 0490 | Keep reference host snapshot preparation explicit |
| 0505 | Local evaluation series evidence and native Codex reference |
| 0506 | Judge frozen project corpus in each originating environment |
| 0507 | Report fixed corpus uncertainty without equality claims |
| 0508 | Discover semantic captions in corrected pilot judges |
| 0509 | Judge decoded CSV export values in a corrected pilot |
| 0510 | Judge visible Markdown and note navigation behavior |
| 0513 | Observe persisted CSV records through public export |
| 0514 | Observe composed saved-note captions |
| 0515 | Observe visible CSV exports before state-changing actions |
| 0517 | Use accessible names for editable judge controls |
| 0531 | Guest namespace mounts the project at a public root with project-owned tmp and home |
| 0532 | Commit evaluation summaries as text core only |
| 0535 | Judge app tasks against a prompt-stated contract |
| 0546 | Produce browser-compatible Brotli dependency snapshots |
| 0547 | Frozen prepared dependency snapshots |
| 0557 | Run guest code in a disposable child process holding a rifty V8 isolate (isolated-vm) |
| 0558 | Export the isolate guest bundle and bridge contract as an unstable package |
| 0563 | Run runCode in a pool of long-lived worker processes, each hosting many isolates |
| 0566 | Select guest SharedArrayBuffer access per isolate call |
| 0567 | Snapshot the isolate guest filesystem as a versioned binary blob |
| 0568 | Run guest files in a live sandbox whose state is filesystem bytes held by the consumer |
| 0569 | Port pi CLI 1.6.0 compaction into the agent |
| 0570 | Depend on typebox directly for the public Type export |
| 0572 | Run a sandbox over an immutable template layer kept out of the sandbox's state |
| 0577 | The isolate guest's TextDecoder and TextEncoder are Node v24.16.0's encoding.js, with @exodus/bytes for utf-16 and gb18030 |
| 0578 | Isolate guest Blob and File are Node v24.16.0's blob.js and file.js over a JS byte store |
| 0579 | Isolate guest EventTarget, Event, CustomEvent, AbortController and AbortSignal are Node v24.16.0's event_target.js and abort_controller.js |
| 0582 | Project tools subpath: patch, glob and grep for hosts with their own loop |
| 0583 | Internal hosts never enter committed bytes; recorded evidence is redacted, not rewritten |
| 0591 | Give a run the consumer's own functions, called by guest code over the worker wire, at most once |
| 0599 | Owner reactions run only for revisions whose reach they read |

## Superseded (removed)

ADRs below were removed; load-bearing context grafted into the successor. See git history.

| removed | superseded by | note |
|---|---|---|
| 0013 | 0072 | OPFS hot path; context grafted |
| 0025 | 0043 | dev-server realm; page-realm globals-guard grafted |
| 0028 | 0133 | prod npm-registry proxy; deploy/routing/env contract reshaped, context grafted |
| 0133 | 0163 | prod npm-registry proxy moved from Netlify Function to Yandex Cloud streaming Compute proxy; context grafted |
| 0044 | 0316 | swc/WASIp1 discovery retained; product carrier retired |
| 0047 | 0316 | real WASIp1 proof becomes package-sourced; vendored M8/M10 carrier removed |
| 0046 | 0125 | owner-binding seam; microtask invariant dropped, context grafted |
| 0055 | n/a | retired opencode facade ADR; integration cancelled |
| 0074 | 0077 | SW preview-nav routing; ported into ADR-0077 |
| 0092 | n/a | retired opencode facade ADR; integration cancelled |
| 0138 | 0142 | eval interception now feasible via QuickJS real realm; context grafted |
| 0169 | 0177 | workspace TypeScript rule; absent-workspace vendored fallback removed |
| 0216 | 0261 | background durability, learned-pin SWR, and stamp fault history grafted |
| 0224 | 0263 | sealed root retained; finite Playground companion owns first-party plans/tools without exposing the owner |
| 0241 | 0261 | exact request/artifact identity and snapshot migration grafted |
| 0231 | 0267 | host bootstrap leaves guest `process.env`; recursive-worker context grafted |
| 0260 | 0276 | shared guard law retained; closed vocabulary gains applied-evidence semantic replacement |
| 0277 | 0278 | finite plans/catalog/TS/SCM/archive grafted; terminal state and owner preview registry added |
| 0179 | 0284 | git-facade ownership retained; scalar result replaced by ordered rows plus explicit path gaps |
| 0197 | 0292 | Solid testability motive retained; Workbench companion now owns lifecycle and semantic test seams |
| 0269 | 0294 | shared table and `_compile` retained; `.js`-only dispatch replaced by Node suffix selection |
| 0045 | 0326 | dedicated MessagePort rationale retained; unconditional structured-clone fork IPC and mixed public/control frames replaced |
| 0308 | 0328 | generic registry retained; recipe v2 adds admission, exact dependency projection, and materialization-owned bins |
| 0328 | 0335 | recipe-v2 authority retained; lexical-min/every-install settlement replaced by npm reify operation history and a loud collision ceiling |
| 0335 | 0361 | recipe-v2/bin/ingress clauses grafted verbatim; admission gains the request/replay boundary — lock replay admits the attested recipe pin, requests unchanged |
| 0332 | 0340 | output admission/drain retained; authenticated cross-port write order added |
| 0337 | 0338 | raw trace retained; permissive comparator replaced by exact one-axis native resize steps |
| 0310 | 0344 | Pattern-1 carrier retained; impossible generic unproven-surface gap replaced by finite positive claims and RED-first specific gaps |
| 0187 | 0358 | FIFO-order write-through contract falls to per-path lanes + ancestor fencing + explicit stamp fence; pending boot stamps, checked drains, persist-failure ledger, background command site (per 0216/0261) grafted |
| 0313 | 0371 | opaque entry metadata retained in bootstrap; the N=1 transferable capability-port surface is deleted |
| 0318 | 0371 | verified exact bytes retained; separate manager-lifetime CAS falls to the installed registry twin |
| 0320 | 0371 | instant offline availability retained; the restored installed tree replaces the separate runtime CAS |
| 0321 | 0371 | strict lifecycle motive retained; the ninth correlation engine is deleted with its only consumer |
| 0373 | 0374 | narrow install/run-bin control retained; Workbench entry ownership, nested-only URL, toolchain-only report, shared-WASM boundary and ADR-0371 registry-twin authority grafted |
| 0374 | 0375 | explicit Worker/API/registry authority retained; Vite identity, lifecycle and build-only finalizer removed from generic no-COI control |
| 0433 | 0533 | Vite root-URL repair removed with the root-watch policy; installed Vite is upstream bytes, a `/`-rooted project takes upstream's code paths |
| 0511 | 0535 | connected workflow corpus freeze (booking/expense) retired; contract-first app cases calibrate before freeze |
| 0512 | 0535 | contextual choice-caption projection retired with the booking/expense judges |
| 0516 | 0535 | native date/time/number input owner retired with the booking/expense judges |
| 0518 | 0535 | action-context control binding retired; the contract names its controls |
| 0519 | 0535 | workflow-operation discovery through context retired; no discovery layer |
| 0520 | 0535 | record identity outside captions retired; records are declared by the module API |
| 0521 | 0535 | caption-presentation corroboration retired with 0520 |
| 0522 | 0535 | persisted-effect record observation retired; judges are ordinary tests against a stated API |
| 0523 | 0535 | independent reservation display observation retired with the booking case |
| 0524 | 0535 | reservation field projection retired with the booking case |
| 0525 | 0535 | record observation settlement retired with the engine |


## Corrections (active)

Active ADRs below carry in-place correction notes; only the named clause is
superseded.

| ADR | corrected by | note |
|---|---|---|
| 0026 «`process.arch === 'wasm'`» | 0601 / note 2026-12-11 (§Corrections) | `process.arch`, `os.arch()`, and `os.machine()` report `'wasm32'` from `NODE_PROCESS_IDENTITY`; `process.platform === 'rifty'` stands; breaks guest code testing `process.arch === 'wasm'` |
| 0345 «`arch: 'wasm'` unchanged» | 0601 / note 2026-12-11 (§Corrections) | `arch` amended to `'wasm32'` (`process.release` and `process.platform === 'rifty'` unchanged) |
| 0309 readiness publication gating child admission | 0602 / note 2026-12-11 (§Corrections) | child admission never refuses on stamp state or `/tmp`; FIFO stays; shadow `runtimeBindings` require trusted claim + validated traced lock |
| 0415 saved-only admission rule & lock-only binding read | 0602 / note 2026-12-11 (§Corrections) | unified across saved and non-saved projects; shadow `runtimeBindings` require a trusted install claim + validated traced lock |
| 0153 «`O_NOFOLLOW` inert» | 0596 / note 2026-12-09 (§Corrections) | a link as the final name is `ELOOP` |
| 0167 fs adapter «no exec-bit, no symlink, mode always `100644`» | 0596 / note 2026-12-09 (§Corrections) | `100755`/`120000` staged and checked out; mode-only change unseen by status/diff |
| 0568 «rifty's FS has no links» | 0596 / note 2026-12-09 (§Corrections) | links and modes exist; snapshot v2 carries them |
| 0050 D1–D3 (`lstat ≡ stat`, `realpath` = normalise, no links) | 0596 / note 2026-12-09 (§Corrections) | the VFS has links; D4 (`readdir` options) stays |
| 0567 §1 format v1 | 0596 / note 2026-12-09 (§Corrections) | v2 carries modes and links; v1 still read (files 0o644, dirs 0o755) |
| 0541 §2 «Do not claim general public `util.types.isProxy` support for arbitrary pre-bootstrap host objects» | note 2026-12-09 (§Corrections) | public `isProxy` answers from the tracker, never throws; what it cannot know is a declared compat row per host (manager) |
| 0469 §Decision «verified — Firefox: … lanes run by manual dispatch» | note 2026-12-08 (§Corrections) | the lane is not run (user); the tier rests on the 2026-09-27 reading, no-COI 109/110 |
| 0585 Consequences «Not seen: … runner-level `retries`» | note 2026-12-08 (§Corrections) | `check:test-oracles` refuses runner retries other than 0 (PR #672) |
| 0586 §Nightly «gate's retries … `--retries=0`» | note 2026-12-08 (§Corrections) | gate and nightly Playwright lanes run retries 0; hosted flag removed (PR #672) |
| 0588 §Decision 4 «non-PR → hold on its incident, enqueue again once the fix is on `main`» | note 2026-12-08 (§Corrections) | a candidate red not from the diff is enqueued again at once; the root fix is assigned apart (user) |
| 0153 §3 «`COPYFILE_FICLONE_FORCE` → `NotImplementedError`» | note 2026-12-09 (§Corrections) | `ENOTSUP`, destination removed, as Node on ext4 |
| 0576 §2 «Open» (pieces, staging) and the FsSync method set | note 2026-12-09 (§Corrections) | delivered: pieces with a prefix visible mid-write; `syncFile` added; OPFS persist residual |
| 0576 §2 (fs.ts's side) and Consequences «rename-over … sees the new file», for `cp` | notes 2026-12-05 (§Corrections) | zero-length and append-fd writes as Linux; `cp` over an open file leaves the realm's fd `ENOENT`, never the new file (PR #520) |
| 0532 §1 «`report.json.gz` (producer report, immutable)» | 0583 / note 2026-12-03 | immutable bar redaction of internal names and developer-machine listings; previous hash kept in ADR-0583 |
| 0424 §1 «Export only `src/index.ts`» | note 2026-12-03 | plus `@riftydev/agent/project-tools` (patch/glob/grep, no Pi, no session; issue #521; ADR-0582) |
| 0580 Consequences «An unhandled `'error'` … 8 MiB or more ends an isolate run by memory» and its Declared row | note 2026-12-01 | closed by PR #515: inspect lists no string keys of a typed array past 2^16 elements; own extra keys there not printed (declared, `runtime-js/inspect-long-typed-array-extra-keys`) |
| 0450 §3 owner of `Error.prepareStackTrace` and its default; Consequences «Chromium's `undefined` default» | 0581 / note 2026-11-29 | one realm owner (`internal/error-stack-hook.ts`) holds Node's default from realm boot and ADR-0450's accessor; projection unchanged |
| 0575 §7 «three adjacent PRs», «8a and 8b merge only once 8c's PR is open» | note 2026-11-30 | 8b merged ahead as tests only (PR #496, the manager); «no `main` runs two cores» stood until the next row, «none holds an unwired core for an open-ended time» stands; 8a and 8c unchanged |
| 0575 §2 notes 2026-11-29 «every rifty realm sets the slot before guest code, so the key exists on every host» | note 2026-12-01 (8c-i) | not in the isolate: io's primordials there are built before `setUp()` sets `Error.prepareStackTrace`, so `ErrorPrepareStackTrace` is absent (Node's own 813 keys) |
| 0575 §7 «No `main` ever runs two cores»; Supersession «when unit 8c lands» | note 2026-12-01 | the user's order, the isolate first: 8c-i wires the isolate guest only, `main` carries two cores (one per realm) until 8c-b; supersession at 8c-b; «none holds an unwired core for an open-ended time» stands (8a adjacent to 8c-i) |
| 0575 §2 note 2026-11-29 «one core per active process», «a same-realm child gets its own core» | note 2026-12-01 (review round 5) | 8a ships no registry and reads no active process: the host creates one core per process; a same-realm child's core and its caching are 8c-b's; two capture moments stand |
| 0171 §2 «bake the module id» of the binding; per-module `Function` proxy | note 2026-12-07 (manager) | Node resolves from the calling module; one `Function` per realm, in-place sites routed, `import()` built through other paths rejects with `function-constructor-passed` |
| 0574 §4 DEP0169 caller detection (`isInsideNodeModules` walk) | note 2026-11-24 | removed, the user's choice: `url.parse` never emits DEP0169 (declared); DEP0170 unchanged |
| 0391 TypeScript worker exact-bytes pin, "pin update stays explicit" | note 2026-11-24 | worker pin excludes its leading built sibling-chunk imports (esbuild form, ≤2048 bytes), sibling hashes zeroed; linkage no longer pinned; runtime edits no longer re-pin, no per-re-pin ADR line; `chunk-EMDIREKY.js` whole-file |
| 0323 §3/§4 browser lanes on every ready PR push; drafts node-free | note 2026-12-06c | review rounds (draft) run static + node; any push to a ready PR (or a PR opened ready) withholds the browser lanes and returns it to draft (`ready-push.yml`); the ready run's `CI gate` is the only merge verdict |
| 0323 note 2026-12-06 «heavy lanes wait for green `lint-and-typecheck`» on a merge_group candidate | note 2026-12-07 | candidate lanes start beside `static-queue` (same steps, anchor); PR/push runs still wait; `CI gate` requires the event's job of the pair |
| 0323 §3/§4 heavy lanes start beside lint | note 2026-12-06 | heavy lanes wait for green `lint-and-typecheck`; red/timed-out static → heavy skipped, `CI gate` red, never cancelled |
| 0323 note 2026-12-06 «heavy lanes wait for this job» (build inside `lint-and-typecheck`) | note 2026-12-06b | `build` its own job beside static; heavy lanes wait on static only, `e2e-deploy` also on `build`; non-green build → `CI gate` red |
| 0323 §3 heavy lanes on every code-affecting PR push | note 2026-11-24 | draft PR → only change-scope/lint/gate; code-affecting draft gate red by design; `ready_for_review` runs the full gate |
| 0323 §4 `CI gate` `always()` clause | note 2026-11-24 | `!cancelled()`: cancelled run → gate `cancelled` without a runner; failed/timed-out dependency in a live run still reds it |
| 0069 D3 TextDecoder set and "matches `StringDecoder`" clause | note 2026-11-17 | utf8/utf16le decoder keeps a leading BOM (`ignoreBOM: true`); `latin1`/`binary` decode via Buffer, not windows-1252 TextDecoder |
| 0226 / 0384 / 0417 no-COI generated-client activation | 0539 / note 2026-10-20 | upstream Node client through SW children; shared COI client retained |
| 0163 decision 1 production base, decision 4 Netlify-not-owning `/npm-registry` + smoke target, TL;DR "Netlify static only" | 0528 / note 2026-10-14 | Yandex VMs unreachable; production registry route is a same-origin Netlify proxy rewrite to `registry.npmjs.org`, eddy OFF in the production build; decisions 2, 3, 5 + Yandex config stand as runbook |
| 0445 rule 5 control-port-only exit request; Consequences "no-COI command keeps its own settlement" | note 2026-09-25 | the drain settles with the active process's first terminal (every kernel child unchanged); no-COI command and runBin report that status, the command replaces its realm only when a live non-timer handle outlives it |
| 0326 advanced-IPC-serialization loud-gap + launch-plan `ipc: 'none' \| 'json'` clauses | 0448 / notes 2026-09-23, 2026-09-25 | fork `serialization: 'advanced'` rides the public lane as a native structured clone with Node's view/refusal rules; handles, callbacks/options, channel `ref()`/`unref()` stay gaps; launch plan `ipc` gains `'advanced'` |
| 0416 active node-entry v4 version | 0448 / note 2026-09-23 | v5 carries program launch `ipc: 'advanced'`; SQLite absence semantics unchanged |
| 0448 active node-entry v5 version | 0449 / note 2026-09-25 | v6 carries program and worker-thread `execArgv` (`-r`/`-C`/`--experimental-import-meta-resolve`); advanced IPC unchanged |
| 0443 §2 "stay absent" clause | 0464 / note 2026-09-25 | a member a ❌-listed mode reaches first with a bare `TypeError` ships with Node's shape — real data or a named `NotImplementedError` (`vm.constants`, `http.Agent`) |
| 0348 §2 link-only-placeholder clause | 0443 + 0464 / notes 2026-09-23, 2026-09-25 | an observed link/load-time edge whose real behavior rifty cannot supply ships as a named `NotImplementedError` member; 0464 adds a member a ❌-listed mode reaches first with a bare `TypeError` (`http.Agent`); called edges on the claimed path still need the real contract |
| 0136 option-1 no-permanent-global-hook premise; Decision install/restore-on-raw-slot clause | 0450 / note 2026-09-25 | once an offset script ran the realm keeps ADR-0450's owned accessor; the window reads/writes the hook value through it and never deletes it; scoped TS remap unchanged |
| 0007 D-006 best-effort tiers / §Infrastructure weekly cron | 0469 / note 2026-09-27 | evidence tiers: Chromium supported/gating, Firefox verified, WebKit capability-verified; cross-engine lanes manual dispatch only, no schedule/release gate; PR blocking stays declined |
| 0007 cron-removal landing status | 0007 note 2026-09-29 | `ci-cross-browser.yml` schedule removed in PR #362; epic `browser-support-floor` closed |
| 0372 decisions 1 and 3 sync-capability-only OPFS admission | 0476 / note 2026-09-28 | paired OPFS admission also requires callable `createWritable`; other decisions remain |
| 0372 no-COI reload carrier location | 0372 note 2026-09-04 | carrier moved intact to `tests/no-coi/no-coi-opfs-reload.spec.ts`; required no-COI CI lane executes I5; decision unchanged |
| 0072 inherited COI + async-OPFS backend-selector clause | 0372 / note 2026-09-01 | dedicated-Worker sync-OPFS capability is authority; other 0072 decisions stand |
| 0165 generic isolated-only detector description | 0372 / note 2026-09-01 | generic VFS may select OPFS no-COI; Playground COI gate/degradation contract unchanged |
| 0006 debug-disable-flag clause | note 2026-08-23 | withdrawn: substituted packages are native — behavioral comparison lives in Node parity oracles; per-package override stays |
| 0349 webpack default-host clause | 0355 / note 2026-08-11 | deployed starter visibly allow-lists only the exact browser page hostname; generic plan/runtime stays zero-field |
| 0354 no-allow-list consequence | 0355 / note 2026-08-11 | truthful Origin plus an exact singleton project allow-list preserves hosted WDS security; rewrites and unbounded allow-lists remain forbidden |
| 0158 public-Body-only consumption proof | 0158 / note 2026-08-11 | WebAssembly streaming is an unconditional whole-realm loud gap; public Body consumers remain counted |
| 0352 dynamic host bootstrap / publish-before-import proof | 0352 / note 2026-08-11 | static sealed entry admits one-shot init only after listener install and host URL publication |
| 0351 no-other-pre-entry-consumer proof clause | 0351 / note 2026-08-11 | physical node-eval parity wrapper awaits runtime readiness; product registrations remain direct |
| 0004 `require(ESM)` hard-error clause | 0348 / note 2026-08-10 | Node 24 synchronously links and evaluates ESM graphs without TLA |
| 0009 unconditional async-wrapper assumption | 0348 / note 2026-08-10 | one AST transform feeds async import and synchronous require evaluators |
| 0030 raw ArrayBuffer copy/deferred clauses | 0350 / note 2026-08-11 | ArrayBuffer and SharedArrayBuffer inputs alias backing storage; typed arrays still copy |
| 0053 shared JS/TS extension-fallback clause | 0348 / note 2026-08-10 | TS-aware fallback stays on import; require uses Node's legacy suffix set |
| 0032 request-state release / current-version clauses | 0331 / note 2026-07-27 | SyncRpc v3 retains a claimed request through versioned reply consumption |
| 0084 #17 `inFlight` guard / #18 early release clauses | 0331 / note 2026-07-27 | shared `HANDLING` is sole exchange authority through caller consumption |
| 0011 worker-exit / raw-output handoff clauses | 0332 / note 2026-07-27 | child seal authenticates exit; runtimes receive semantic output writers |
| 0038 raw stdout/stderr `MessagePort` handoff clauses | 0332 / note 2026-07-27 | runtimes receive semantic byte writers; kernel retains ports and output-cut state |
| 0039 deferred stdio abstraction-lift clause | 0332 / note 2026-07-27 | `KernelProcessSpec` exposes semantic writers; kernel retains output transport |
| 0122 stdout/stderr port-matching clause | 0332 / note 2026-07-27 | stdin remains port-backed; stdout/stderr use semantic byte writers |
| 0157 four-stdio-port / `makeStdioWriter` clauses | 0332 / note 2026-07-27 | stdout/stderr are kernel semantic writers; stdin and IPC remain ports |
| 0326 unspecified final-output drain authority | 0332 / note 2026-07-27 | one process-wide cut and exact per-stream committed targets prove drain |
| 0326 unspecified descendant-settlement/output-cut order | 0333 / note 2026-07-27 | fence admission, signal exact routes child-first, then await close-checkpoint settlement or peer death before the ancestor output cut |
| 0326 node-entry v2 active-shape clause | 0339 / note 2026-07-30 | atomic v3 retains program/worker-thread and public-IPC discrimination, adding exact eval with no v2 reader |
| 0339 print-mode unconditional explicit-exit suppression clause | 0339 / note 2026-07-30 | only pre-completion exit suppresses; post-completion exit or error flushes once first |
| 0011 recursive private PID allocator clause | 0326 / note 2026-07-26 | recursive children reserve owner-root ProcessManager identities over the trusted SAB attachment |
| 0012 realm-local unified-registry clause | 0326 / note 2026-07-26 | one federated owner-root process tree; nested managers own only direct physical Workers |
| 0130 D4 generated direct-command selector | 0327 / note 2026-07-26 | exact script bytes select canonical direct entry versus installed `.bin`; no template-ID dispatch |
| 0146 PTY-over-fork-IPC clause | 0326 / note 2026-07-26 | PTY frames use the private control lane on the same physical port |
| 0150 P6b fork-control / all-node-server dedicated path clauses | 0326 + 0327 / note 2026-07-26 | private frames carry control; only canonical direct-entry scripts use the dedicated controller |
| 0155 §2 permanent serve handoff; 0342 Workbench release-on-port | 0385 / note 2026-09-08 | one foreground drain follows listening ports through final close; runtime terminal precedence retained |
| 0155 public `rifty:node-listening` clause | 0326 / note 2026-07-26 | typed private descendant control reports listening/removal/physical exit |
| 0157 unconditional process IPC / `postListening` clauses | 0326 / note 2026-07-26 | public JSON IPC exists only for fork; private host adapter reports lifecycle |
| 0162 worker-thread IPC lane clause | 0326 / note 2026-07-26 | worker threads keep structured clone and thread identity, outside the process table |
| 0174 generic `.bin` dedicated-node lifecycle wording | 0327 / note 2026-07-26 | installed nodemon uses generic `.bin`; canonical direct scripts retain their controller |
| 0267 v1-only bootstrap-shape clause | 0326 / note 2026-07-26 | atomic v2 adds exact public-IPC discrimination with no dual reader |
| 0042 global first-wins-flat clause | 0303 | surviving direct identities reserve root-visible slots before serial descendant first-wins placement |
| 0175 globally request-ordered placement clause | 0303 | direct reservation precedes descendant DFS; prefetch/network completion remains non-authoritative |
| 0263 generic origin-contention rejection clause | 0293 / note 2026-07-18 | callback-null origin contention has public `WorkbenchOriginOccupiedError`; same-page/capability/request/init failures remain fatal |
| 0263 four-worker/extraction clauses | 0282 / note 2026-07-16 | companion host supplies dedicated TypeScript worker; sealed semantic operations replace private App imports |
| 0278 exact session-tools / legacy-prefix conversion clauses | 0282 / note 2026-07-16 | TS recovery, durability wait, and root-free terminal restoration are public companion semantics |
| 0278 depth-insensitive archive `.git`/`.rifty` exclusion clause | 0286 / note 2026-07-17 | Git and nested ordinary `.rifty` round-trip; root `.rifty` remains private |
| 0278 snapshot v2 serialized identity / templateId / stale-version proof clauses | 0346 / note 2026-08-10 | snapshotId covers canonical v3 bytes; templateId names v3; stale v2 rejects before effects |
| 0280 Decision: public `/` = exact project tree; `/`-rooted traversal and destructive-mutation clauses | 0531 / note 2026-10-16 | the project mounts at `publicProjectRoot` (default `/home/project`) beside project-owned `/tmp`, `/home/rifty`; refusal applies to every mount point |
| 0278 terminal-state public cwd and archive root `/` | 0531 / note 2026-10-16 | both mean the project root; a persisted cwd outside the project falls back to it |
| 0281 package-private durability operation clause | 0282 / note 2026-07-16 | `awaitDurability()` is public but exposes no backend, report, path, owner, or transport |
| 0276 exact-preplan-or-loud-throw Git clause | 0276 note 2026-07-15 | opaque lower-level worktree plans may use a repo replacement candidate; applied owner endpoints remain the only reset evidence |
| 0010 every-method-throws / terminal-state clause | 0181 | client `request`/`get` route over host `fetch()`; `createServer`/`Agent`/TLS options still loud-throw |
| 0142 D1 no-COI toolchain default | 0383 | Tier defaults to rewrite with explicit quickjs opt-in; generic default and engine limits unchanged |
| 0380 D1 discovery removal | 0382 | Missed example consumer retained; explicit compiler preload prepares synchronous discovery |
| 0170 synchronous discovery prerequisite | 0382 | preloadTsconfigPaths before opt-in construction; explicit maps/default paths remain immediate |
| 0017 A-025 deferral clause | 0147 | cross-realm WebSocket reachability shipped; M12 still owns streaming/backpressure |
| 0017 A-024 raw TCP clause | 0017 note 2026-06-18 | raw OS TCP is a final browser ceiling; connect APIs throw directed `NotImplementedError`s |
| 0015 preview1 redirect / `esbuildShimFiles` consolidation clauses | 0316 / note 2026-07-24 | registry remains the substitution owner; catalog-owned esbuild-wasm recipe replaces the legacy esbuild carriers |
| 0027 third-shim promotion trigger | 0156 | Vite browser shims now use the typed `browserShimFileSets` registry |
| 0027 esbuild per-file overlay clauses | 0316 / note 2026-07-24 | synthetic esbuild package replaces only esbuild; typed overlays remain for Rollup and LightningCSS |
| 0036 `synthesizePreviewUrl(path)` host clause | 0189 / note 2026-07-04 | SW preview HTTP routing now synthesizes `localhost[:port]`; `PREVIEW_LOCAL_HOST=preview.local` remains for explicit legacy HMR bridge paths |
| 0040 synthetic host bump-trigger clause | 0189 / note 2026-07-04 | `SW_ROUTING_VERSION` pins `synthesizePreviewUrl` Host synthesis, not the legacy `PREVIEW_LOCAL_HOST` literal alone |
| 0011 A-008 / M11 checked-in WASI esbuild carrier | 0316 / note 2026-07-24 | registry esbuild-wasm is the sole product runtime; preview1 is an explicit package-sourced guest |
| 0051 accepted WebAssembly CPU targets | 0156 | `wasm32` is admitted alongside `wasm`; native platform packages remain unsupported |
| 0051 esbuild post-install overlay premise | 0316 / note 2026-07-24 | registry substitution replaces the retired preview1 overlay; native policy stands |
| 0052 vendored-WASI transform provider premise | 0316 / note 2026-07-24 | public hook stays provider-neutral; Node parity injects host esbuild and product proof uses registry admission |
| 0053 vendored-WASI transform provider premise | 0316 / note 2026-07-24 | resolver behavior stands; no provider is prescribed |
| 0070 shadow-registry esbuild-binding / published esbuild-transform exports | 0316 / note 2026-07-24 | both carrier subpaths removed; pure internal catalog replaces the transform surface |
| 0135 baked snapshot contains preview1 carrier | 0316 / note 2026-07-24 | snapshots use registry-owned substitutions; setup semantics stand |
| 0135 instant zero-network clause | 0371 | instant skips npm install; the exact esbuild-wasm twin rides the restored tree and needs no separate runtime acquisition |
| 0172 Playground vendored-WASI consumer consequence | 0316 / note 2026-07-24 | public side-effect-free runner remains; product esbuild no longer consumes it |
| 0173 vendored-WASI build preparation clauses | 0316 / note 2026-07-24 | registry esbuild-wasm owns product builds; installed Vite ownership stands |
| 0173 D5 Vite 8 build/preview loud-reject clause | 0317 / note 2026-07-25 | exact Vite 8.0.16 builds and previews through the installed CLI; Vite 7 remains default and Vite 8 HMR stays off |
| 0188 esbuild alias placement / preview1 redirect clauses | 0316 / note 2026-07-24 | synthetic registry recipe replaces only esbuild; rollup/lightningcss and generic installer/provenance rules stand |
| 0193 Playground esbuild bridge consumer premise | 0316 / note 2026-07-24 | public precompiled-Module and cross-realm behavior remain without a product esbuild consumer |
| 0226 D6 vendored WASI CLI remains | 0316 / note 2026-07-24 | exact preview1 package is an explicit guest; registry esbuild-wasm is the sole product runtime |
| 0263 host-resolved esbuild WASM deployment field | 0311 / note 2026-07-24 | registry recipe owns esbuild runtime bytes; other host-resolved deployment assets stand |
| 0078 Vite runtime/config fields and direct `createServer` clauses | 0174 / note 2026-07-13 | Vite specs retain install/seed/UI data; installed `.bin/vite` owns execution |
| 0145 browser transport clause | 0147 | browser shim is now the generic WebSocket bridge |
| 0145 `server.hmr.channels` payload path | 0151 | Real-Vite now uses Vite native `server.ws` over rifty `http.Server.on('upgrade')` |
| 0145 Vite 8 default HMR scope | 0161 | Vite 8 template disables HMR until socket/HMR parity is re-proven for the Rolldown WASI path |
| 0145 editor-write/plugin-injection clauses | 0174 / note 2026-07-13 | installed Vite polls the owner VFS; curated invalidation IPC/plugin injection are retired |
| 0150 P6b Vite/file-change-IPC clauses | 0174 / note 2026-07-13 | dedicated child is node-server-only; Vite uses the generic `.bin` child; fs.* invariant stands |
| 0161 `ProjectSpec.hmr` policy owner | 0174 / note 2026-07-13 | visible seeded Vite config owns Vite 8 `server.hmr: false` |
| 0173 curated Node-API runner clause | 0174 / note 2026-07-13 | installed CLI owns build/preview/config/args; old helpers are deleted |
| 0174 deferred curated-helper cleanup | 0174 note 2026-07-13 | direct Vite/helpers/file-change IPC deleted; installed `.bin/vite` is the only Vite path |
| 0165 Starter bundle shape | 0165 note 2026-06-29 | preset `source` overlay removed; `files[]` is the ordinary file bundle and must include the template entry |
| 0166 D-a vendored fallback clause | 0177 | workspace-installed `node_modules/typescript` is required; missing or broken workspace TS fails loudly |
| 0054 WS/SSE upgrade risk note | 0151 | WebSocket `server.on('upgrade')` now works over the bridge; SSE stays streaming HTTP |
| 0054 pipe-sink deferral | 0154 | `Readable.fromWeb(webStream).pipe(res)` is implemented; full `node:stream/web` remains unclaimed |
| 0151 control-frame keepalive clause | 0151 note 2026-06-19 | control frames relay end-to-end; the peer answers pings (real `ws` auto-pongs + `'ping'`, browser-like clients silently pong), transport no longer auto-pongs |
| 0152 §1 narrow-set / network gap | 0158 | global `fetch` now counted (ref on dispatch, held until body consumed); dispatcher backstop moved to an uncounted host timer; §1 shape unchanged, named set grew |
| 0152 §1 named handle set | 0447 / note 2026-09-25 | a manually referenced `MessagePort` is counted (one ref per port; `unref()` or `close()` of either pair end releases; transfers that would hide a release are named throws); listener referencing stays an explicit gap; §1 shape unchanged, named set grew |
| 0152 §1 named handle set | 0529 / note 2026-10-16 | pending host-task-async Node-surface requests are counted (Blob/File reads, WebAssembly compile/instantiate, SubtleCrypto, host-backed Response/Request bodies; global `WebSocket` until `close`); microtask-settled fs.promises/zlib stay uncounted; §1 shape unchanged, named set grew |
| 0152 §1 first zero-ref sample settles the drain; §3 every recorded rejection is fatal | 0445 / note 2026-09-25 | a zero-ref drain settles after one more host task confirms it (late Chromium `unhandledrejection`); a rejection a process listener handles is canceled and not recorded; the no-listener default stays stderr + exit `uint8(exitCode ?? 1)` read after the `'exit'` listeners (1 unless one reassigns it), a rejection's printed and requested at the trap and the drain records that exit |
| 0152 §1 named handle set; 0445 rule 6 natural exit (worker thread; `node <file>`, `node -e`, execSync child) | 0446 / note 2026-09-25 | a live `worker_threads.Worker` is counted through Node's own `Symbol(kHandle)`/`Symbol(kPublicPort)` references (napi-rs can neuter them), a worker realm's `parentPort` is counted while referenced by its `'message'` listeners, worker-thread realms drain uncapped then exit naturally, and no natural exit calls the reassignable `process.exit`; ADR-0445's "worker-thread natural exit stays with map item 8" gap is closed; §1 shape unchanged, named set grew |
| 0157 §1 `exit()` clause | 0445 / note 2026-09-25 | `exitCode` starts `undefined`; `exit()` without an argument uses it, emits `'exit'` once before the kernel exit request, and natural exit calls it |
| 0155 §5 loud-only interactive-stdin clause | 0230 / note 2026-07-13 | owner PTY pump ships flowing stdin, explicit EOF, and pause/resume; ADR-0225 ships live resize; pull/raw gaps stay loud |
| 0157 §4 forward-target/interim-guard clause | 0230 / note 2026-07-13 | Node and `.bin` children consume flowing stdin; pull/raw surfaces remain exact loud gaps |
| 0135 §4 slug = preset.id reuse key | 0165 | multi-project: install-stamp slug becomes project-scoped (`slug=projectId\|'scratch'`); same-Starter projects must not share node_modules; cleanup fires on root/projectId change |
| 0090 H1/checklist drift | 0185 / note 2026-06-29 | filename/index `0090` is authoritative despite the body H1 typo; VFS primitives shipped earlier, and playground rename now uses `renameSync` instead of `copyTree`+`rm`; `vfs/native-renamesync` backlog item removed |
| 0195 rejected "client-persisted dep-set→hash map" | 0194 §8 | learned pins implement it — a new project in the same profile has no stamp (measured 2026-07-02: full origin POST vs ~0 browser-cache GET); TTL + the same verification gates keep staleness safe |
| 0182 launch speed quote | 0182 note 2026-07-07 | production `auto` browser benchmark is 1.88x; the older ~6x remains only the Node/sandbox model, and h2/h3 claims stay gated by the transport-matrix item |
| 0261 "0187 persist-ledger/checked-drain/FIFO/pending-boot rules stand" scope note | 0358 / note 2026-08-15 | ADR-0187 fully superseded; the FIFO clause falls to per-path lanes + explicit stamp fence; ledger, checked-drain, and pending-boot rules continue in 0358 |
| 0261 whole-tree-rename "removal-before-rename via write-through FIFO" proof | 0358 / note 2026-08-16 | the ordering proof now rides ADR-0358's structural subtree fences (rm/rename fence pins); the removal-before-rename conclusion stands, only its mechanism changed |
| 0359 plumbing "existing owner→page durability channel" clause | 0359 note 2026-08-16 (#256 first-open unit) | that channel is per-project token-gated — mute for the first-open materialization drain; progress rides an owner-level `workbench:durability-progress` control message on the same ipc; per-project vfs frame hop removed; shape/surface/reach/honesty stand |
| 0311 manager/capability/CAS runtime-source clauses | 0371 / note 2026-08-31 | exact installed esbuild-wasm twin + local size/hash verification; no-host and single-authority clauses stand |
| 0346 separate runtime-asset CAS clause | 0371 / note 2026-08-31 | exact member rides ordinary snapshot node_modules; replay tarball cache stands |
| 0361 concrete esbuild/runtime-binding and unchanged-kernel-port clauses | 0371 / note 2026-08-31 | registry twin + package-path binding; runtime asset and capability-port surfaces removed |
| 0194 §8 learned-pin 30-min hard-TTL clause | 0261 | freshness is SWR: fresh <1800s, stale from 1800s to <24h, dropped at 24h |
| 0261 every copied project reinstalls consequence | 0329 | ordinary copies stay untrusted; authority-mediated destructive Save rebinds exact trust after destination proof |
| 0194 deferred upstream-registry lever | 0194 note 2026-07-07 | on-VM A/B resolved the fork: eddy now uses direct `https://registry.npmjs.org`; the browser standard install path still uses the CORS registry proxy |
| 0188 bridge-backed dual esbuild entries | 0226 / note 2026-07-13 | one install-time CJS overlay reads the exact Worker-owned runtime slot; other 0188 installer/shim/provenance clauses stand |
| 0237 non-undefined runtime signal clause | 0239 / note 2026-07-12 | falsy signal is absent; invalid signal errors preserve Node acquisition order; valid supported signal stays a pre-lock loud gap |
| 0075 permanent program tab / program-model guard | 0075 note 2026-06-29 | initial tabs are preset/project-owned ordinary file tabs (`openFiles`), path-keyed by absolute VFS path; no `PROGRAM_TAB_ID`/program model; same-path opens reuse one model |
| 0076 Program-tab safety paragraph | 0076 note 2026-06-29 | real-vite entry/source files use the ordinary path-keyed editor write path; no special program tab; writes still reach owner/worker, so no silent copy |
| 0097 synthetic upstream URL example | 0189 / note 2026-07-04 | preview-frame port context unchanged; `routePreview` forwards `localhost:<port>` upstream URLs |
| 0137 backlog path / follow-up status | 0137 note 2026-06-23 | shell `.bin` execution backlog file retired after owner-worker child path + non-dev `npm run` routing landed; `execSync` node-entry residual remains separate |
| 0143 pre-ADR backlog reference | 0143 note 2026-06-23 | pre-ADR analysis backlog file retired after shell `.bin` transport closure; ADR-0143 remains the historical record |
| 0144 owner CLI in-realm phrase | 0144 note 2026-06-23 | `.bin` commands now run in supervised child workers over owner remote-fs; `execSync` node-entry residual remains separate |
| 0146 P2 wholesale owner-shell target | 0146 note 2026-06-23 | delivered package-tooling slice closes `.bin` via owner-worker child execution; `execSync` node-entry residual remains separate |
| 0159 Transform-stream deferral | 0178 | `createGzip()` / `Gzip` landed for the Vite preview compression consumer; the rest stays loud |
| 0159 one-shot flush knobs | 0159 note 2026-06-29 | `flush` / `finishFlush` are behavior-affecting and now throw instead of being accepted no-ops |

## Appendix A — Q→ADR provenance

Promoted `OPEN_QUESTIONS` ids → ADRs.

| Q | ADR |
|---|---|
| Q-2026-05-23-001 | 0009 |
| Q-2026-05-23-002 | 0025 (removed) |
| Q-2026-05-23-003 | 0026 |
| Q-2026-05-23-004 | 0027 |
| Q-2026-05-23-005 | 0018 |
| Q-2026-05-23-006 | Rejected / 0010 |
| Q-2026-05-24-007 | 0028 (removed) |
| Q-2026-05-25-touch-utimes | 0029 |
| Q-2026-05-27-002 | 0046 (removed) |
| Q-2026-05-27-003 | 0049 |
| Q-2026-05-29-001 | 0048 |
| Q-2026-05-29-002 | 0050 |
| Q-2026-05-30-001 | 0051 |

## Appendix B — D→ADR map

| D | ADR |
|---|---|
| D-001 | 0002 |
| D-002 | 0003 |
| D-003 | 0004 |
| D-004 | 0005 |
| D-005 | 0006 |
| D-006 | 0007, 0469 (tiers + legend) |

D-007..D-009 (stop-on-irreversible → record-and-continue, inflections) were process decisions; process is no longer recorded in ADRs — see `AGENTS.md` + `docs/process/decision-workflow.md`.

## Numbering

No reserved numbers. The JS-runtime perf plan's provisional **0081–0093** band was materialised in the M11/M12 merge — **0082–0093** as ADRs, **0081** retired into `docs/process/decision-workflow.md` (reversibility rule 4, record-decisions-not-diffs). `pnpm adr:new <area> "Title"` auto-allocates from a machine-local counter seeded from repo max; each successful allocation increments that counter before the ADR is written, so parallel worktrees on one machine get distinct numbers. `--number NNNN` authors a specific free number. `tools/adr/new.mjs` and `tools/refs/check.mjs` keep an (now empty) `RESERVED` set in sync with this note.

## Historical references

Moved/removed docs are still cited inside older (immutable) ADRs; their content moved or closed. **Do not rewrite those in-ADR references — this note resolves them.** `tools/refs/check.mjs` enforces this table (every cited `docs/…` path must resolve, redirect, or be tombstoned here), so it cannot silently rot.

Moved (redirect to the live path):

- `PROJECT_PLAN.md` → `AGENTS.md` (mission/scope) + `docs/adr/` (architecture decisions) + `docs/ROADMAP.md` (milestones)
- `docs/ARCHITECTURE.md` → `AGENTS.md` §Mission (vision/scope) + `docs/adr/` (strategic decisions D-001..D-006, isolation, COI)
- `OPEN_QUESTIONS.md` → `docs/backlog/<area>/`
- `docs/compat/` → `docs/public/compat/`
- `docs/perf/` → `docs/backlog/perf/reference/`
- `docs/backlog/tests/` → `docs/backlog/toolchain-build/reference/`
- `docs/PUBLISHING.md` → `docs/public/publishing.md`
- `docs/hosting-netlify.md` → `docs/public/hosting-netlify.md`

Removed, no successor (resolve to git history):

- `REVIEW_ACTIONS.md`, `TASKS.md` — closed review/acceptance ledgers
- `docs/follow-ups-2026-05-27.md`, `docs/follow-ups-architecture-review-2026-05-27.md`, `docs/large-targets-readiness-2026-05-27.md`, `docs/review/2026-05-26-architecture-review.md` — closed review/follow-up ledgers
- `docs/processes/ecosystem-sweep.md`, `docs/backlog-distribution-and-ide.md` — folded into `docs/backlog/<area>/`
- `docs/opencode/`, `docs/opencode-rifty-feasibility-2026-05-30.md`, `docs/opencode/HANDOFF.md` — retired server-facade exploration, not retained
- `docs/compat/{m10-tooling,sqlite,opencode-tool-ceiling,browsers}.md` — compat pages dropped in the `docs/public` split (not regenerated)
- `docs/backlog/playground/terminal-node-command.md` — completed backlog item, removed on close; the record is ADR-0155 + the code (ADR-0130/0155 still cite it)
- `docs/backlog/runtime-js/in-process-harness-vitest-ipc-noise.md` — completed backlog item, removed on close; physical-child runtime smokes and their lifecycle tests are the record (ADR-0130 still cites it)
- `docs/backlog/npm-client/shadow-cache-ledger-independent-completion-order.md` — completed backlog item, removed on close; forced alternate completion plus exact-multiset shadow cache ledgers are the record
- `docs/backlog/kernel/sab-ring-protocol-violation-flake.md` — completed backlog item, removed on close; explicit contender/reply phase proofs and owner-bounded Worker cleanup are the record
- `docs/backlog/runtime-js/execsync-node-entry-loader.md` — completed backlog item, removed on close; `execSync`'s child now routes through the node-entry module loader (shebang + relative imports), the record is ADR-0137/0143/0150 + the code (ADR-0137/0143/0146 + `docs/backlog/shell/d-owner-worker-milestone.md` still cite it)
- `docs/backlog/kernel/worker-per-process-residuals.md` — completed backlog item, removed on close; ADR-0230 + runtime stdin parity are the record (ADR-0155/0157 still cite it)
- `docs/backlog/shell/pty-live-resize.md` — completed backlog item, removed on close; ADR-0225 + terminal/worker resize tests are the record

Retired ADR numbers (process moved to `AGENTS.md`, no longer recorded as ADRs; `docs/process/decision-workflow.md` is a stub): **0008, 0022, 0024, 0033, 0063, 0064, 0081**. Older ADRs may still cite these — they resolve there, not to a file. Older docs may also cite `CLAUDE.md` — it is a symlink to `AGENTS.md`. `tools/refs/check.mjs` treats them as retired so the citations don't dangle. (0081 = reversibility rule 4 "record decisions, not diffs"; its rule text is in git history.)

## Declined concepts

Ideas ruled out on evidence — consulted by `rifty-to-backlog` dedup and every
audit sweep before re-proposing. One row per concept: why it lost, where the
record lives. Append rows; revival by NEW evidence takes an ADR that notes it
here.

| Concept | Declined | Why |
|---|---|---|
| Tracker-hosted goal map (wayfinder-style plan state in GH issues) | 2026-08 | contract state must ride the PR diff atomically with code; issues are out-of-band mutable — issues stay inbox/mirror only |
| Spike-harness branches with contract pointers | 2026-08 | ownerless git-ref artifacts rot (`refs:check` cannot validate branches); inline the minimal repro command in the evidence block instead |
| Marker/merge-base goal gates (`goal_baseline`, `check:goal-contract`, `check:budget`) | 2026-08 | goal/map/ledger split makes frozen-ness = file immutability; bands live in the ledger, review-owned — the gate code priced more than it caught |
| Shadow-registry debug-disable flag (`disableShadowRegistry` / env switch) | 2026-08-23 | all substituted packages are native and cannot run in-browser regardless; behavioral comparison lives in Node parity oracles; SCSS comparison exists via unsubstituted pure-JS `sass`; install-artifact audit does not justify a public surface. Record: git history of the `npm-client/shadow-registry-disable-flag` draft + ADR-0006 correction |
| Child-side project-FS cache or owner sync-RPC bypass | 2026-08-26 | violates ADR-0150 owner-SSoT freshness; the completed hot-path goal removed one hop and JSON framing without a second state owner. Record: `docs/backlog/perf/reference/child-fs-rpc-hot-path.md` + ADR-0365/0366 |
| SW-delivered COI as the existing-app no-COI tier | 2026-08-31 | works only by applying isolation headers to the whole host and reloading it, violating preserved host posture. Record: `docs/backlog/distribution/reference/sw-coi-shim-probe.md` |
| Pending-ready session (executable guest before the trusted stamp / early `openProject` reply, deferred durability flush) | 2026-09-01 | measured C4: an early reply is not a ready Node session — fetch/prepare/setup stay on the path and owner death in the window is the cold-restore path anyway; `openProject` resolution stays the one named await for first materialization. Record: `docs/backlog/vfs/reference/storage-open-reopen-candidate-benchmarks-2026-09-01.md` §C4 + ADR-0425 §Decision5 (amended 2026-12-11 by ADR-0602: child admission no longer refuses on stamp state; `openProject` still awaits first materialization) |
| Runtime heartbeat for no-COI wedge detection | 2026-09-04 | the wedged realm cannot service it; caller timeout owns detection at tier `works`. Record: ADR-0377 |
| Vite identity policy in no-COI SDK/runtime infrastructure | 2026-09-04 | destination is the shared-memory-free class; installed bytes select behavior and Vite 7 is only the oracle. Record: ADR-0375 |
| Realm-wide async-source census for resident readiness | 2026-09-04 | browser promises/EventTargets have no complete handle census, while counting all sources rejects harmless Vite cleanup. Loader-generation port ownership proves cause instead. Record: ADR-0378 |
| Fresh Worker before every initial resident start | 2026-09-04 | changes ADR-0377 existing-Worker start, emits an observable reset and duplicates the explicit restart lifecycle. Record: ADR-0378 |
| COI-default plus an OPFS force/opt-in knob | 2026-09-04 | COI does not discriminate dedicated-Worker sync OPFS capability; the knob preserves silent memory fallback. Record: ADR-0372 |
| Async-OPFS support as paired backend selector | 2026-09-04 | main windows expose async OPFS but cannot host the required sync mirror. Record: ADR-0372 |
| Catch every OPFS init failure as memory | 2026-09-04 | collapses unsupported capability with permission/storage failure and hides durability loss. Record: ADR-0372 |
| SDK-owned no-COI Worker with top-level and nested URLs | 2026-09-04 | admits sibling runtime mirrors and ambiguous ownership; Workbench owns the composed entry. Record: removed ADR-0374, retained by ADR-0375 |
| Private eval globals or deep host imports for no-COI tooling | 2026-09-04 | hidden untyped API plus a second VFS authority. Record: removed ADR-0373/0374, retained by ADR-0375 |
| Public Workbench project/terminal surface for the no-COI build tier | 2026-09-04 | imports the COI owner/kernel topology and unrelated dev lifecycle. Record: removed ADR-0373/0374, ADR-0377 |
| Restore shadow-asset CAS/port delivery for no-COI tooling | 2026-09-04 | installed registry-twin bytes already own delivery; another cache/protocol authority has no forcing constraint. Record: removed ADR-0374, ADR-0371/0375 |
| Broad `sandbox.exec()` inside the no-COI build tier | 2026-09-04 | shell parsing, streaming, stdin, cancellation and preview normalization are independent scope. Record: removed ADR-0373/0374 |
| Queue overlapping no-COI toolchain calls | 2026-09-04 | one shared mutable realm makes overlap invalid; FIFO adds fairness/cancellation state instead of loud busy rejection. Record: removed ADR-0373/0374, ADR-0376 |
| Host-side boolean as toolchain admission owner | 2026-09-04 | remote from delivered Worker frames; retaining Worker defence creates two owners. Record: ADR-0376 |
| Package/project FIFO as toolchain admission | 2026-09-04 | queues and imports unrelated durability/lifecycle semantics. Record: ADR-0376 |
| New Worker per finite toolchain operation | 2026-09-04 | loses one VFS/loader/binding authority and requires unproven cross-realm coherence. Record: ADR-0376 |
| COI Workbench child-process fabric for no-COI resident tools | 2026-09-04 | SAB-backed topology is unavailable on the target page. Record: ADR-0377 |
| New Worker per resident tool | 2026-09-04 | loses the authoritative VFS/runtime and introduces cross-Worker coherence. Record: ADR-0377 |
| Caller-owned rebuild/reinstall/preview assembly after a wedge | 2026-09-04 | misses restart/death/dirty observability and hides network retry in application code. Record: ADR-0377 |
| Independent patches at resident ownership escape sites | 2026-09-04 | repeated provenance-lie at one seam requires one deep admission module. Record: ADR-0379 |
| Separate public `onLifecycle` subscription for no-COI sandbox | 2026-09-04 | duplicates existing `runtime.on` lifecycle authority. Record: no-COI dev-HMR Contract+RED correction |
| From-scratch docs site as the no-COI existing-app persona | 2026-09-04 | it has no host posture to preserve and should use real isolation; third-party no-origin preview remains separate embed scope. Record: `docs/backlog/distribution/reference/sw-coi-shim-probe.md` |
| Toolchain feature report on generic sandboxes | 2026-09-04 | generic sandboxes retain their hardware capability report; toolchain-only rows require explicit toolchain admission. Record: removed ADR-0373/0374, ADR-0375 |
| No-op TextDecoder install as the SAB-less realm guard | 2026-09-04 | it does not exercise the private decode path that held the bare-SAB failure. Record: worker-realm-compat-bare-sab-referenceerror pickup, ADR-0162 |
| Move N=1 declared-gap cause projection into runtime-js | 2026-09-04 | the policy is Workbench-local and runtime-js public/internal surfaces stay closed. Record: bounded-not-implemented-cause-projection Final correction |
| Workflow-substring step for no-COI I5 inclusion | 2026-09-04 | raw text permits conditional skip and sends failures to a different report; moving the exact spec into `tests/no-coi` makes discovery authoritative. Record: `docs/backlog/distribution/reference/no-coi-ci-closure-proof-evidence.md` |
| Ref-drain plus zero-live-timer resident readiness gate | 2026-09-04 | rejects harmless Vite cleanup yet misses native deferred sources; causal port ownership replaced it. Record: ADR-0377 correction, ADR-0378 |
| Automatic preview reconnect after no-COI restart | 2026-09-04 | existing WebSocket does not reconnect; explicit iframe reload is the honest `works` policy. Record: ADR-0377 |
| Workspace transaction or journal in no-COI tier `works` | 2026-09-04 | crash-atomic trees require robust-class machinery; the tier promises acknowledged flush plus a dirty marker only. Record: ADR-0377 |
| Automatic retry during no-COI recovery | 2026-09-04 | peer loss cannot prove non-application; hidden retry risks duplicate effects. Record: ADR-0376/0377 |
| Exactly-once no-COI recovery | 2026-09-04 | no durable operation journal exists at tier `works`; the contract makes no exactly-once claim. Record: ADR-0377 |
| Hidden restart/recovery queue | 2026-09-04 | concurrent restart rejects; queueing adds order/cancellation state outside the tier. Record: ADR-0377 |
| Crash-proof no-COI workspace durability | 2026-09-04 | termination before flush may cross generations; only the dirty marker is promised. Record: ADR-0377 |
| Vite-specific build-only installed-tree finalizer | 2026-09-04 | generic installed-tree finalization must follow package bytes, not Vite identity. Record: ADR-0375 |
| Published embedder conformance / test-fixture package (`@riftydev/verify`, `@webcontainer/test`-style) | 2026-09-17 | public probe page + version matrix + support contract for test infrastructure is a standing theme, not a bounded goal; the no-COI and packed-consumer lanes plus the in-repo reference host carry upgrade confidence. Record: issue #345 triage; `docs/backlog/distribution/reference/no-coi-agent-host-kit-close.md` |
| `page-locks` required for the sdk-toolchain support mode | 2026-09-17 | requiredness follows composition operations; the SDK path takes no Web Lock; a host with its own lease composes it from `checks`. Record: ADR-0437 D3, ADR-0438, `docs/public/sandbox-support.md` |
| Headless ANSI / line-assembly / severity helpers in `@riftydev/terminal` | 2026-09-17 | the terminal owns none of them (ADR-0198 display plane); severity-from-text is a heuristic; chunk→line is ~10 host lines carried by the reference host. Record: issue #345 triage |
| `downloadTrace()` package export | 2026-09-17 | 12-line DOM helper on the consumer side of D-002; not a public API entry. Record: issue #345 triage |
| Fast second-opener rejection through a namespace-keyed lease / heartbeat | 2026-09-27 | a terminated Worker holds the replica guard ~2 s with the same native error as a live competitor; a cross-page lock overturns ADR-0428 and ADR-0402 D6 and re-opens the `page-locks` row; user chose typed occupied + visible wait. Record: `docs/backlog/distribution/reference/no-coi-agent-host-kit-close.md` Decisions |
| SDK-held applied-snapshot identity / `ensureSnapshot` / producer metadata sidecar | 2026-09-27 | an install stamp by another name (ADR-0417); apply into an empty target or a typed conflict, the host manages the rest — «никакой проверки идентичности не нужно». Record: `docs/backlog/distribution/reference/no-coi-agent-host-kit-close.md` Decisions |
| Legacy OPFS layout migration or read path for a 0.x major | 2026-09-27 | «не нужно продумывать механизма миграции для 0 мажора»; ADR-0425 D8 and ADR-0432 stand. Record: `docs/backlog/distribution/reference/no-coi-agent-host-kit-close.md` Decisions |
| Guest network in the isolate host (the guest opening connections itself: `fetch`/sockets) | 2026-11-29 | user on the manager's «Рекомендую: прямой сети нет никогда;»: «Полностью согласен. Даже питаться не стоит. Мне кажется, это просто огромная дыра в безопасности.» («питаться» — voice input for «пытаться», the manager's reading). The manager's reading, not the user's words: a filtered direct network (an egress policy) is the same concept; outbound work only as a function the host runs and checks — its guest-side shape, open then, is now a named function per run (user 2026-11-29, «да» on «Наружу гость ходит только явным вызовом функции хоста. fetch и https.get остаются громкой ошибкой.»). Asked the same day and not answered: whether a guest `fetch` may ever be run by the host. Record: git history of goal `epics/isolate-host-guest-calls-host-functions` §Decisions (deleted at closure) + ADR-0591 §Context |
| Installing packages at run time in the isolate guest (`npm install` on the fly) | 2026-11-29 | user on the manager's «npm install на лету требует сети у гостя, а её нет вообще; нативные модули прямо записаны в «не цели» проекта.»: «Тут я согласен, потому что изолейт это скорее про то, что мы дали коробочку с содержимом и разрешили в ней что-то делать, а не про то, что нужно чего-то накачать, установить, и вот это вот все.» The manager's reading: packages come prepared by the host (today: a template); the guest installs nothing at run time. Record: git history of goal `epics/isolate-host-guest-calls-host-functions` §Decisions (deleted at closure) |
