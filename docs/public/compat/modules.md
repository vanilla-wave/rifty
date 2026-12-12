# Compatibility matrix — Modules (M2)

Hand-maintained (the `pnpm compat:generate` data-driven sink isn't wired yet — the script is a drift-check skeleton). Update this file by hand after touching conformance/integration tests.

| Feature | Status | Notes |
|---|---|---|
| `require('./other.js')` | ✅ | Explicit extension |
| `require('./other')` | ✅ | Node fallback: `.js`, `.json`, `.node`; never implicit `.mjs`, `.cjs`, or TS-family suffixes |
| `require('./dir')` | ✅ | Resolves via directory `index.js` |
| `require('./dir')` with `package.json.main` | ✅ | The nonstandard `package.json.module` field is ignored |
| `node_modules` walk-up | ✅ | |
| Scoped packages (`@scope/pkg/sub`) | ✅ | |
| `package.json` `exports` (string) | ✅ | |
| `package.json` `exports` (subpaths) | ✅ | |
| `package.json` `exports` (conditional) | ✅ | `node`, `import`, `require`, `module-sync`, `default`, plus a `fork`/`Worker` child's `-C`/`--conditions` (row below); author declaration order wins |
| `package.json` `exports` (wildcards `*`) | ✅ | |
| `package.json` `imports` (`#name`) | ✅ | Exact, wildcard, and conditional `imports` map entries |
| JSON modules via `require` | ✅ | |
| JSON modules via `import` | ⚠️ | Default export as Node; the namespace also carries each top-level key as a named export (Node: `default` only) — row "ES module resolution and shapes Node differs on" |
| `node:` built-ins | ⚠️ | Registry supports `node:` and bare built-ins; each module is a tested subset. Static named-import validation uses that delivered runtime object's enumerable keys, not a speculative full Node export table; an unimplemented Node method remains a link-time miss until its real implementation lands. Exception (ADR-0443): `fs.statfsSync`, `child_process.spawnSync` and `process.memoryUsage` (+ `memoryUsage.rss`) — linked or bound at load by vitest 4.1.11 / tinyexec — are ❌ members: present with Node's descriptor (named imports link, `.bind` works), every call throws `NotImplementedError('<module>.<member>')`, never a value; feature detection (`typeof`) sees a function. ADR-0464 adds members a ❌ mode reaches first: `vm.constants` (real) and `http.Agent` (construction throws `node:http.Agent`; ❌ a call without `new` — `http.Agent()`, `util.inherits` + `Agent.call(this)`, also `https.Agent` — throws V8's bare class-call `TypeError` where Node constructs: `backlog/net/http-agent-call-shape`). `node:constants` is the faithful flattened union of `fs` + Linux-ABI `os` + `crypto.constants` (ADR-0153): real Node numeric values for known keys, `undefined` for absent keys — Node's shape. Reading a constant never throws; the unimplemented-behavior gap surfaces at the syscall (e.g. `fs.openSync` throws `NotImplementedError` for `O_SYNC`/`O_DSYNC` durability, `COPYFILE_FICLONE_FORCE` answers Node's `ENOTSUP` of a filesystem without reflinks, ADR-0153 note 2026-12-09). `node:vm` covers `Script`, `createContext`, `isContext`, `runInThisContext`, `runInContext`, `runInNewContext`, `compileFunction` and `constants` (Node's frozen symbols; a `DONT_CONTEXTIFY` context is a ❌ `NotImplementedError('vm.createContext.DONT_CONTEXTIFY')`, ADR-0464); generic default engine is a real QuickJS realm (cross-realm isolation); no-COI toolchain defaults to degraded rewrite (ADR-0383), with `createContext` name metadata and `codeGeneration.strings` / `codeGeneration.wasm` controls. Host-realm `runInThisContext` / `Script#runInThisContext` honour `lineOffset` / `columnOffset` (ADR-0450); sandbox offsets and Timeout/`displayErrors`/`cachedData`/`contextExtensions` remain loud gaps. See the node:vm section below. A builtin's ESM namespace lists keys in object order (`default` first), not the spec's sorted order — tracked in `backlog/runtime-js/builtin-esm-namespace-key-order`. |
| `node:events` | ⚠️ | Node v24.16.0's own `lib/events.js` (+ `internal/events/abort_listener`, `fixed_queue`, `events/symbols`, `assert` and the statements read of `internal/{errors,validators,util,util/inspect}`), generated from pinned sources with a drift check and printed with esbuild `keepNames` (ADR-0580, `pnpm check:node-events-drift`); the same object is `@riftydev/io`'s `EventEmitter` under every rifty module. Node's own `test-event-emitter-*`/`test-events-*` (36 files): isolate 28 of 34 run give live Node's outcome, Workbench and SDK 26 of 34 (`packages/isolate-host/tests/node-events-suite.test.ts`, `tests/{browser-unit,no-coi}/node-events.spec.ts`); parity `events/*`. Not Node's: on Workbench, SDK and in-process an `EventTarget` is the host's (in-process: Node's own class, but not this `events`' internals), so `getEventListeners(t)`/`listenerCount(t)` of one throw `TypeError` (`reading 'get'`), `getMaxListeners(t)` before `setMaxListeners(n, t)` throws `ERR_INVALID_ARG_TYPE` (Node `10`), no EventTarget MaxListeners warning, and an earlier `stopImmediatePropagation()` hides `addAbortListener`/`once(…, {signal})` (`backlog/runtime-js/stream-core-abort-listeners-host-event-target`, the user's); `setMaxListeners(n, signal)` works on every host. An `ERR_*`'s `stack` header is Node's `Name [CODE]: message` on the guest realms (ADR-0581's realm hook; an unhandled `emit('error', 'str')` prints Node's `Error [ERR_UNHANDLED_ERROR]: Unhandled error. ('str')`). With no function in the `Error.prepareStackTrace` slot (a guest deleted or replaced it) these errors' headers are the bare class name (`TypeError`), the message lost: Node's own text defines `message` after `super()`, as ADR-0581's adapted copies do not; `err.message`, `err.code` and `String(err)` stay Node's, but `console.log(err)`/`util.inspect(err)` and the fatal print of an uncaught one lose the message text (Node prints it; table in ADR-0580, `backlog/runtime-js/node-source-error-text-lost-without-stack-hook`). `String(fn)` of Node's functions is the bundle's print (`function once22(type2, …)` in the isolate; `name`/`length` are Node's on every host and on the minified production Workbench and SDK builds), V8 names `EventEmitterAsyncResource2` in its class-constructor message (`backlog/runtime-js/builtin-function-names`). `EventEmitterAsyncResource#asyncId`/`triggerAsyncId` throw `NotImplementedError('async_hooks.AsyncResource.asyncId' \| '…triggerAsyncId')` (sync-scope `AsyncResource`, `backlog/runtime-js/async-hooks-silent-stubs`). `util.inspect` of an emitter prints no `Symbol(kCapture)`/`Symbol(shapeMode)` keys (`backlog/runtime-js/util-surface-completions`). A MaxListeners warning names an emitter by Node's constructor-name rule (`[process]`, `[Server]`; the forms Node prints by type, tag, by a built-in prototype the guest altered or through a Proxy: `backlog/runtime-js/inspect-default-format-gaps`), but `process.stdout`/`stderr`/`stdin` (`backlog/runtime-js/process-stdio-writable-end-surface`) and `fs.ReadStream`/`WriteStream` (`[FileReadStream]`/`[FileWriteStream]`, Node's `internal/fs/streams` comes with the stream core, 8c). `primordials` are Node's own `per_context/primordials.js`, run per realm before guest code (`pnpm check:node-primordials-drift`); a guest replacing an intrinsic later changes what Node's file changes (parity `events/intrinsics-*`, `process-util-replaced`, `inspect-intrinsics-replaced`), but where rifty's `AsyncResource`, `process.emitWarning`/`nextTick` and `util.inspect` read live (`backlog/runtime-js/post-guest-paths-use-replaceable-intrinsics`). On the production Workbench `process` comes from another bundle's copy: `process instanceof require('events')` is false and `defaultMaxListeners` does not reach it (`backlog/toolchain-build/worker-bundle-shared-runtime-dedup`) |
| `util.format('%s')` / `util.inspect` of a Proxy | ⚠️ | As isolate-host.md "`util.format` / `util.inspect` of a Proxy" (shared runtime code): traps run where Node reads the target; a `Map` Proxy or revoked Proxy throws; a trap throwing on the `toString`/`Symbol.toPrimitive` read throws in `%s` where Node prints. `backlog/runtime-js/format-inspect-proxy-traps` |
| `node:vm` value crossing as a Promise (QuickJS engine) | ❌ | A context Promise reaching the host (`runInNewContext('Promise.resolve(1)')`, an async function's result, a Promise property) throws `QuickJSUseAfterFree: Lifetime not alive` (Node: the Promise); Promises inside the context work. `backlog/runtime-js/vm-quickjs-promise-use-after-free` |
| `.map`/`filter`/`slice` of a `node:vm` context array (QuickJS engine) | ⚠️ | Silent: the result is a host array (Node: the context's) — `util.isDeepStrictEqual(vm.runInNewContext('[1, 2]').map((x) => x), [1, 2])` → `true` (Node `false`). The context array itself is the context's (`constructor`, deep equality: parity `vm/quickjs-array-constructor`); `backlog/runtime-js/vm-membrane-array-host-constructor` |
| `util.format('%s')` of a `node:vm` value | ⚠️ | A context's array/object is inspected as Node; a context `Date`/`Error` is `String()`ed (Node inspects: ISO date / stack) — the membrane's prototypes carry no own `constructor`. `backlog/runtime-js/vm-membrane-percent-s-branch` |
| `node:module` helpers | ⚠️ | `createRequire`, `builtinModules`, `isBuiltin`, `Module.*` mirrors of those helpers, and compile-cache status constants are implemented. `register` / `registerHooks` (Node's module customization hooks) have Node's function shape and throw `NotImplementedError('module.register' | 'module.registerHooks')` when called (Node runs the hooks). Compile-cache persistence is an explicit browser ceiling: `enableCompileCache()` returns `FAILED` with a message (never fake `ENABLED`), `getCompileCacheDir()` returns `undefined`, and `flushCompileCache()` is a quiet no-op. Parity case `modules/module-builtins-surface` pins the matching constants/function surface; conformance pins the unavailable-cache ceiling. Not Node's: `require('node:module')` is a helper object, not Node's `Module` function (`prototype`, `_resolveFilename`, `_load`, `_extensions` absent; a `Module.prototype.require` patch throws `TypeError`), and `syncBuiltinESMExports` is a no-op (code read). Draft `backlog/runtime-js/node-module-builtin-module-class` |
| `node:url` legacy API (`parse`, `resolve`, `resolveObject`, `format`, `Url`) and `node:querystring` | ⚠️ | Node v24.16.0's own `lib/url.js`, `lib/querystring.js`, `lib/internal/querystring.js`, generated from pinned sources with a drift check (ADR-0574, `pnpm check:url-legacy-drift`); every call of Node's own url/querystring tests gives Node's record on the runtime-js lane, the COI Workbench and the isolate guest (`url-legacy-corpus.test.ts`, `tests/browser-unit/url-legacy.spec.ts`, `packages/isolate-host/tests/url-legacy.test.ts`; parity `url/legacy-*`, `querystring/unescape-override`); DEP0170 as Node. Not Node's: `toASCII` of a non-ASCII or `xn--` hostname label uses the host's load-time `URL` plus ada's punycode round trip (the user's choice 2026-11-24) — measured on Chromium 148 (2026-11-24; another version may differ) it differs from Node on 358 of 6 622 hostnames (Unicode 17 IdnaTestV2, probe hosts, every ASCII character after a non-ASCII label, number labels, `xn--xn--` spellings, review-round-4 corners): 306 Bidi (the browser checks RFC 5893 across the name, ada per label and partly: `aא.com` Node `xn--a-0hc.com`, rifty `ERR_INVALID_URL`), 30 host code points the WHATWG parser forbids and ada passes (C0 controls, DEL, and `*` on Chromium: `ñ\u0001.com` Node `xn--\u0001-qga.com`, rifty `ERR_INVALID_URL`), 1 mapped `%` (`a％41.com` Node `ERR_INVALID_URL`, rifty `aa.com`), 4 Unicode labels whose ASCII part starts with `xn--` (`Σxn--` Node `xn--xn---kod`, rifty `ERR_INVALID_URL`: every `xn--` label of the browser's result is checked, an encoded Unicode label cannot be told from an input one), 3 input `xn---<p>` labels with an empty ASCII part (`xn---ida` Node `xn---ida`, rifty `ERR_INVALID_URL`: the round trip re-encodes it as `xn--ida`; also on the runtime-js lane), 14 labels that begin with a combining mark ada's Unicode-17 list lacks (U+1AC1–1ADD, U+1AE4–1AEB, U+0CF3, U+0ECE, U+1715, U+1DFA, U+0C3C; Unicode or `xn--` form: `᫁` Node `xn--brf`, rifty `ERR_INVALID_URL`; Chromium only; 7 marks × 2 forms pinned, a reviewer's `xn--[a-z0-9-]{1,3}` sweep found 46); the classes are what this corpus shows, not a proof that no other input differs; a reviewer's no-COI run on Firefox 150 and WebKit 26.4 (2026-11-24, before the round-1 corner rows) differed on 310 rows, all inside the 311 then pinned; each pinned; the isolate guest throws `NotImplementedError('url.toASCII')` there (isolate-host.md). `url.domainToASCII`, `domainToUnicode`, `urlToHttpOptions` and `url.format(URL, options)` where an option changes the output throw `NotImplementedError('url.<member>')` / `('url.format.options')` (`backlog/runtime-js/node-url-legacy-format-and-helpers`); `URLPattern`, `fileURLToPathBuffer` are absent (`backlog/runtime-js/node-url-urlpattern-file-url-to-path-buffer`); rifty never emits DEP0169 (Node: once per process for a `url.parse` caller outside `node_modules`) — so no `'warning'` event for it and no `process.throwDeprecation` exit (Node prints the result, then exits 1 on the uncaught DEP0169; rifty exits 0; row `dep0169-ceiling.cjs`): caller detection was removed, the user's choice 2026-11-24, after three review rounds broke it through the guest's `Error` state (ADR-0574 §Corrections; rows `dep0169-rows.cjs`, `error-state-rows.cjs`); on no-COI DEP0170 fires once per sandbox realm, not per `node` run (process.md "Shared realm across no-COI `node` invocations"); a Node error's stack header lacks its `[CODE]` (`backlog/runtime-js/node-error-code-label`) |
| Deep equality (`assert.deepEqual`/`deepStrictEqual`/`notDeep*Equal`/`partialDeepStrictEqual`, `util.isDeepStrictEqual`) | ⚠️ | Node v24.16.0's own `lib/internal/util/comparisons.js` (+ `internal/util/types`, `internal/assert`, the statements read of `internal/{util,url}`), generated from pinned sources with a drift check (ADR-0593, `pnpm check:node-comparisons-drift`): `URL`s, `Error`s (`message`, `name`, `cause`, `errors`), boxed primitives, extra own keys on `Map`/`Set`/`Date`/`RegExp`/arrays/typed arrays, holes, `NaN`/`-0`, loose vs strict, symbol keys, prototypes (and `util.isDeepStrictEqual`'s `skipPrototype`), typed array kinds, `ArrayBuffer`/`SharedArrayBuffer`/`DataView`, cycles, `Map`/`Set` with object keys, `WeakMap`/`Promise` identity and getters as Node on every host (parity `assert/deep-equal-shapes`, isolate `deep-equal.test.ts`, browser-unit `deep-equal.spec.ts`); `util.types` checks read internal slots. Not Node's: on browser hosts a host web class whose Node class keeps its state in own symbol keys compares by the host's own keys — `util.isDeepStrictEqual(new Blob(['a']), new Blob(['bb']))` → `true` (Node `false`; the isolate's `Blob` is Node's); two distinct `CryptoKey`s throw `NotImplementedError('util.isDeepStrictEqual.CryptoKey')` (`backlog/runtime-js/deep-equal-host-web-classes`). Silent, every host: an array or typed array longer than 4096 elements is compared without its own string keys — `util.isDeepStrictEqual(Object.assign(Buffer.alloc(4097), { x: 1 }), Buffer.alloc(4097))` → `true` (Node `false`; also on the expected side of `partialDeepStrictEqual`; own symbol keys are compared at any length; to know the length an array's `length` is read once more per side, a `Proxy`'s `get` trap sees it; `backlog/runtime-js/deep-equal-long-array-keys`). `util.types.isPromise` reads the `[[Class]]` brand: a non-promise that answers `[object Promise]` (`{ [Symbol.toStringTag]: 'Promise' }`, `Object.create(Promise.prototype)`, a `Proxy` of a promise) is a promise to `util.types` and compares by identity (`util.isDeepStrictEqual` of two → `false`, Node `true`), a `Promise` with another `Symbol.toStringTag` compares by its keys (`backlog/runtime-js/util-types-is-promise-brand`); without `Error.isError` (Chromium < 134) `isNativeError` is `instanceof Error` of the realm. The `AssertionError` text is rifty's (`backlog/runtime-js/assert-message-whole-value`). Cost, approximate (isolate): two equal 1 MiB `Buffer`s ~2.6 ms, 16 MiB ~38 ms (Node 0.03 / 1.5 ms) |
| `node:assert` outside deep equality | ❌ | Silent: `assert.throws`/`rejects` with a validation object pass when a key is absent on the error (`{ code: undefined }`) or a `RegExp` value meets a non-string property (Node: `ERR_ASSERTION`); missing arguments give `ERR_ASSERTION` (Node `ERR_MISSING_ARGS`); `assert.Assert` is absent (`backlog/runtime-js/assert-surface-hand-written`); a `RegExp` `expected` is tested on `err.message` (`backlog/runtime-js/assert-throws-regexp-against-message`). `equal`/`notEqual` are Node's `==` (two `NaN`s equal) |
| `url.fileURLToPath`/`pathToFileURL` with `{ windows: true }` | ❌ | Silent: the option is ignored, the answer is POSIX — `fileURLToPath(new URL('file:///C:/x'), { windows: true })` → `'/C:/x'` (Node `'C:\\x'`), a UNC URL throws `ERR_INVALID_FILE_URL_HOST`; `backlog/runtime-js/node-url-file-url-windows-option` |
| `url.fileURLToPath` argument errors | ⚠️ | A wrong type is not Node's `ERR_INVALID_ARG_TYPE`: `fileURLToPath(5)`/`({})` → `ERR_INVALID_URL_SCHEME` (`pathToFileURL` matches Node, parity `url/path-to-file-url-arg-type`); `backlog/runtime-js/node-url-file-url-argument-errors` |
| `node:path/posix` | ⚠️ | `node:path/posix` and bare `path/posix` are builtins returning `require('node:path').posix` itself: ESM default, namespace and dynamic `import()`, CJS `require`, `isBuiltin`, `builtinModules` (parity `path/posix-subpath-import`, `path/posix-subpath-require`). Gaps vs Node 24: the object lacks `matchesGlob`, `_makeLong` and the `posix`/`win32` cross-references (property read `undefined`, named import a link-time `SyntaxError`); `require('path') !== require('path').posix` (Node: same object). |
| `node:path` argument validation | ✅ | Node's `validateString`/`validateObject`: `ERR_INVALID_ARG_TYPE` naming the argument (`path`, `paths[i]`, `from`/`to`, `suffix`, `pathObject`); parity `path/arg-type` |
| `node:path/win32` / `path.win32` | ⚠️ | Node v24.16.0's own `lib/path.js` win32 object (generated, ADR-0574 pipeline): Windows semantics on any host as Node gives them on POSIX (`sep` `\`, `join('a','b')` `a\b`, drive/UNC parsing, `resolve` over the process `cwd`). `node:path/win32` and bare `path/win32` return `require('node:path').win32` itself (ESM default/namespace, CJS, `isBuiltin`, `builtinModules`; parity `path/win32-subpath-import`, `path/win32-subpath-require`). Gaps: `matchesGlob` throws `NotImplementedError('path.matchesGlob')` (Node's glob matcher not ported); `path.win32.posix` is rifty's `path.posix` (row above, its gaps) |
| Subpath builtin ids (`module.builtinModules` of Node 24.16.0) | ⚠️ | Every id Node lists is a builtin for `isBuiltin`, listed, and loads with and without `node:` (parity `modules/builtin-subpath-ids`): `readline/promises` and `inspector/promises` load as named refusals (`NotImplementedError` at first use); `node:test/reporters` stays unregistered with `node:test` (❌, `MODULE_NOT_FOUND`). `builtinModules` lists in registration order (Node: sorted) |
| `node:async_hooks` `createHook` / `executionAsyncId` | ❌ | Silent stubs: `createHook` returns a hook whose `init`/`destroy`/`promiseResolve` callbacks never run (`enable()`/`disable()` do nothing), `executionAsyncId()` always returns `0`, `triggerAsyncId` is absent — so vitest `detectAsyncLeaks` and the `hanging-process` reporter (`why-is-node-running`) report nothing. `AsyncLocalStorage` / `AsyncResource.runInAsyncScope` are synchronous-scope subsets. Cross-await ALS gap: `backlog/runtime-js/async-local-storage-await-context`. Tracked in `backlog/runtime-js/async-hooks-silent-stubs` |
| `node:domain` | ❌ | Not a builtin: `require('domain')` throws `Cannot find module 'domain'` (`MODULE_NOT_FOUND`), not a named gap; Node loads it, and a domain's `error` handler takes a timer's throw (Node exits 0, as the handler leaves it). `backlog/runtime-js/node-domain-module` |
| `file:` URL imports | ✅ | ESM-only, as in Node: ASCII-case-insensitive `file:` specifiers resolve through the VFS loader with Node-shaped percent decoding, encoded-separator rejection, and one canonical module identity; `import.meta.url` / `import.meta.resolve` encode resolved POSIX paths through the same codec (parity `modules/file-url-module-identity`). CJS never URL-dispatches: URL-looking strings use ordinary alias/path/package resolution and ordinary misses report `MODULE_NOT_FOUND` (parity `modules/require-url-specifier-strings`, `modules/require-bare-file-package`). |
| `data:` URL imports | ❌ | ESM `import` throws `UNSUPPORTED_PROTOCOL` for every ASCII casing. CJS treats the string as an ordinary path/package name; a usual miss is `MODULE_NOT_FOUND` |
| WebAssembly module imports (`import './a.wasm'`) | ❌ | Static `import` and `import()` of a `.wasm` file throw `NotImplementedError('module-loader.wasm-import')` before any module of the graph runs (Node v24.16.0: a WebAssembly module namespace plus `ExperimentalWarning`); `require` of it is a `SyntaxError` as in Node. `WebAssembly.instantiate(fs.readFileSync(path))` works. Parity: isolate `esm-files.test.ts`, browser hosts `node-file-parity` row `esm-wasm-import-gap` |
| Top-level await that never settles | ⚠️ | Since 2026-12-09 as Node v24.16.0 on the isolate guest, the COI Workbench, no-COI child processes and the parity runner (ADR-0594): an unsettled top-level await in the entry or a dependency, or one awaiting only unref'd work (`.unref()` timers, `AbortSignal.timeout`, `timers/promises` with `ref: false`), prints `Warning: Detected unsettled top-level await at <url>:<line>` with Node's source line and caret and exits 13 (a non-zero `process.exitCode` set first wins, no warning; `'exit'` listeners see 13); a CommonJS entry whose `import()` never settles exits 0. Live-Node rows: isolate `esm-files.test.ts`, browser hosts `node-file-parity` rows `tla-*`, parity `modules/esm-unsettled-tla-*`. Not Node's: an await only a `'beforeExit'` listener settles exits 13 (Node 0; process.md "`'beforeExit'` event"); a `for await` closed early whose `return()` never settles names the loop target, Node the `for` or the closing statement (`backlog/runtime-js/esm-unsettled-tla-for-await-close-position`); an unref'd timer due within the drain's idle check (a few ms) still fires (`backlog/runtime-js/node-eval-unref-timer-fires-during-drain`); a program that started a child process, a `Worker` or a `MessageChannel` keeps the earlier hold of its pending imports (the entry, an `import()`), so its unsettled await hangs or runs on to exit 0 as before (Node 13; rifty cannot count Node's port-listener ref, `backlog/runtime-js/message-port-listener-holds-esm-await`); on the no-COI host (project commands, `runBin`) every such program keeps its earlier outcome: a program whose top-level await never settles keeps running where Node stops with 13 (an `exit(n)` from a timer meanwhile ends it only once the await settles, Node at the exit); one that awaits only unref'd work runs on and exits 0; an `import()` that settles while a module of its graph stays suspended (a sibling threw) ends the run, and that module resumes inside a later run (its shared realm cannot make sure an ended run's code never runs again; a realm per run ends it: `backlog/runtime-js/no-coi-suspended-evaluation-holds`; no-COI pinned rows `tla-unref-timer`, `tla-abort-signal-timeout`, `no-coi-shared-realm.spec.ts`); the line of a top-level `await`, the line where its operand ends, and the closing line of a `for await` loop report stack-frame columns further right, by the site marker's text before the token (`__tla(0,(` = 9, `))` = 2); every other line and every line number is `main`'s (not on no-COI, which marks no site: `backlog/runtime-js/esm-tla-marker-columns`; rows `tla-frame-await-line`, `tla-frame-operand-end`, `tla-frame-operand-end-error`, `tla-frame-for-await-close`, `tla-frame-for-await-body-await-close` pinned; `tla-frame-next-line` = `main`'s); there a CommonJS callback on a native `AbortSignal.timeout` an ended run armed still prints and writes into a later run, as before (`backlog/runtime-js/no-coi-ended-run-native-timer-continuation`) |
| ES module resolution and shapes Node differs on | ❌ | Silent: `import('./dir')` and an extensionless `import('./m')` load (Node `ERR_UNSUPPORTED_DIR_IMPORT` / `ERR_MODULE_NOT_FOUND`); `console.log(require(esm))` prints `{ __esModule: true, default: [Getter] }` (Node `[Module: null prototype] { … }`); a CommonJS module's namespace lists keys in object order (Node sorts); a JSON module's namespace carries its top-level keys as named exports (Node: `default` only); `require.extensions['.js']({}, esmFile)` loads (Node `TypeError`); a query in a `file:` URL import is dropped: one instance where Node loads one per URL; a trailing slash is dropped (`import('./m.mjs/')`, `require('./c.js/')` load the file; Node throws); a percent-encoded relative specifier is not decoded (`./a%20b.mjs` names the file `a%20b.mjs`); a relative import specifier holding `?`/`#` names a file literally so named when one exists (`import('./a#b.js')` loads `a#b.js`; Node reads `#b.js` as a hash). Loud: otherwise a relative `?query`/`#hash` specifier, and `import.meta.resolve` of one, is `MODULE_NOT_FOUND` (Node: one instance per URL / the URL; `backlog/runtime-js/esm-per-url-module-identity`); a package's self-reference by name is `MODULE_NOT_FOUND` (Node loads); the texts of `ERR_PACKAGE_PATH_NOT_EXPORTED`, a missing named export, a CommonJS named export the lexer does not see, `ERR_REQUIRE_ASYNC_MODULE` and `ERR_REQUIRE_CYCLE_MODULE` are not Node's; `import('node:nope')` and `import('nope:x')` are `MODULE_NOT_FOUND` (Node `ERR_UNKNOWN_BUILTIN_MODULE`, `ERR_UNSUPPORTED_ESM_URL_SCHEME`). Measured on the isolate guest, shared loader (browser hosts by source). Pinned rows `packages/isolate-host/tests/esm-files-rows.ts`. `backlog/runtime-js/esm-loader-node-divergences` |
| Caught loader errors (`try { require('./nope') } catch (e)`, and the error a `process.on('uncaughtException')` / `'unhandledRejection'` listener receives) | ⚠️ | As on main: a `ModuleLoadError` (`e instanceof Error`, `name` `'Error'` for `MODULE_NOT_FOUND` and `ERR_REQUIRE_*`), with Node's `code` and, for a CJS miss, `requireStack`, plus rifty's own enumerable `specifier` and `importer` keys (Node has neither; `Object.keys(e)` / spreading shows them). The isolate's fatal report hides them (process.md "Fatal error stderr bytes") |
| `worker_threads.Worker` entry | ⚠️ | Path strings enforce Node's absolute/`./`/`../` grammar and construction-time cwd; file URL objects and cross-realm/Node URL-shaped values decode; invalid strings/types/schemes throw synchronously before thread-id allocation. Data URL objects are constructor-valid but execution emits `NotImplementedError('worker_threads.Worker.data-url')`; `eval: true` throws `NotImplementedError('worker_threads.Worker.eval')`. Tracked in `backlog/runtime-js/worker-eval-data-url-entry` |
| `fork` / `worker_threads.Worker` `execArgv`: `-r`/`--require`, `-C`/`--conditions`, `--experimental-import-meta-resolve` | ✅ | Separate and `--flag=value` spellings; the child's exact `process.execArgv`. Preloads run in order from the child's cwd before the entry (`require.main` unset; a missing one exits 1 with `Cannot find module` and `internal/preload` on stderr); conditions reach require, `require.resolve`, static/dynamic import, `import.meta.resolve`, package `imports` and the preloads; the flag makes `import.meta.resolve` honour its parent. Worker: a falsy/omitted `execArgv` inherits the parent thread's launch options (a mutated public `process.execArgv` is ignored); a truthy non-array is `ERR_INVALID_ARG_TYPE`, a flag without operand `ERR_WORKER_INVALID_EXEC_ARGV`. `fork`: default is the public `process.execArgv` at the call, minus the eval pair when the effective array is that array itself. vitest 4.1.11's pool `execArgv`. Parity `worker_threads/{exec-argv-startup,exec-argv-validation,vitest-pool-shape}`, `child_process/{fork-exec-argv,vitest-pool-shape}`; browser-unit `worker-stdio-exec-argv` (nested inheritance, eval parent); prod `worker-stdio-exec-argv` (ADR-0449) |
| `fork` / `Worker` other startup options | ❌ | Every other token (`--import`, `--no-warnings`, `--experimental-vm-modules`, `--inspect`, `-e`/`-p`, `-r=x`, non-strings) throws `NotImplementedError('worker_threads.Worker.execArgv' \| 'child_process.fork.execArgv')` naming it, before a thread id, hold, child or spawn; so does a `fork` flag without its own operand (Node's fork would take the module path as the operand). A Worker inheriting an eval parent's `-e <source>` stays the named throw — `backlog/runtime-js/worker-threads-inherited-exec-argv` (ADR-0449) |
| Same-realm `fork` / `Worker` startup options and Worker streams | ⚠️ | Without SAB or a kernel Worker URL a child shares its parent's realm: a non-empty effective `execArgv` throws `NotImplementedError('worker_threads.Worker.execArgv.same-realm' \| 'child_process.fork.execArgv.same-realm')`; `stdout: true`/`stderr: true` and reading a Worker's `stdout`/`stderr` throw `NotImplementedError('worker_threads.Worker.stdio.same-realm')` (its output already shares the parent's streams) (ADR-0449 §6) |
| `worker_threads.Worker` `stdout` / `stderr` / `stdin` | ✅ | Prototype getters: `stdout`/`stderr` are `node:stream` Readables, piped into the parent's `process.stdout`/`stderr` (never ended) unless `stdout: true` / `stderr: true`; every chunk is on the stream before `'exit'` and `'end'` follows it (also `terminate()`); an unread captured stream holds nothing; `stdin` is `null`. The non-Node `'stdout'`/`'stderr'` Worker events are gone. Parity `worker_threads/{stdio-streams,stdio-exit-order,vitest-pool-shape}`; browser-unit, prod `worker-stdio-exec-argv` (ADR-0449) |
| `worker_threads.Worker` `stdin: true` | ❌ | Throws `NotImplementedError('worker_threads.Worker.stdin')` before a thread id or hold: no parent-to-worker stdin stream (ADR-0449) |
| Worker stdout vs `'message'` order; read `stdout: true` stream of an `unref()`'d Worker | ⚠️ | Not claimed: Node's order of a worker's stdout chunks and `'message'` events varies run to run, and Node's port hold for a read captured stream depends on loop timing (ADR-0449) |
| `worker_threads.Worker` `argv` / `name` / `resourceLimits` / `transferList` / `trackUnmanagedFds`; `env: null`; non-object `env` | ❌ | The five options are ignored silently (Node: extra `process.argv`, `threadName`, heap limits, transfers) — `backlog/runtime-js/worker-threads-ignored-options`; on the kernel path `transferList` is Node's, and a port in it is a declared ceiling (process.md `transferList` option rows). `env: null` throws `TypeError` where Node starts the worker with a copy of the parent env; a primitive `env` (`5`, `true`, `'ab'`, …) silently becomes an env (empty, or `'ab'` → `{0:'a',1:'b'}`) where Node throws `ERR_INVALID_ARG_TYPE` — `backlog/runtime-js/worker-threads-env-null` |
| ESM static `import` | ✅ | Named, default, namespace, side-effect-only |
| ESM `export` named / default / re-export | ✅ | |
| ESM `export * from` | ✅ | |
| ESM `export * as ns from` | ✅ | |
| ESM dynamic `import()` | ✅ | |
| ESM top-level `await` | ✅ | A module reached by `import()` while an ancestor awaits waits only for its own dependencies, not for that ancestor (parity `modules/esm-tla-dynamic-import-cycle`). Importers of a shared awaiting module resume in the order they reached it. Concurrent roots over a shared awaiting module where one root's TS/JSX preparation is slower evaluate in preparation order (Node: import order): `backlog/runtime-js/esm-module-job-graph-parity` residual 5 |
| ESM live bindings (named import + re-export) | ✅ | Via member access into source-module namespace |
| ESM import binding writes | ❌ | A write to an imported name renders as a read: no throw, the import unchanged (Node: `TypeError: Assignment to constant variable.`); in class code `TypeError: Cannot set property x of [object Module] which has only a getter`; to a namespace import `ReferenceError: Invalid left-hand side …`, or the module fails to compile as a destructuring or logical target. A `{ x = d }` target (also in `for (… of)`, nested) loads and is ignored like any write (before 2026-12-09: the module failed to load). Declared in the import-binding corpus (`esm-import-binding-corpus-main-writes.ts`). Tracked in `backlog/runtime-js/esm-import-binding-write-no-throw` |
| ESM module code strict mode | ❌ | Module bodies run sloppy: undeclared writes create globals (Node: `ReferenceError`), top-level `this` is an object and a plain call's `this` the global (Node: `undefined`; an imported function with a sloppy ESM body sees the global, a strict callee `undefined` as Node). Tracked in `backlog/runtime-js/esm-module-code-sloppy-mode` |
| CJS cycles (half-populated exports visible) | ✅ | |
| CJS `module` metadata and lifecycle | ✅ | One registry record owns `id`, `filename`, `path`, search `paths`, first `parent`, `children`, cache identity, cycle publication, `loaded`, and failed-load unlink (ADR-0325; Node 24 parity). `require.cache` is that registry's CJS view (row below). The entry is Node's main module: `require.main`, `process.mainModule`, `id` `.`, `parent` null; `createRequire` hangs from a detached module (ADR-0571). |
| CJS stack positions | ⚠️ | Every line keeps its native number (the wrapper prefix shares line 1, ADR-0450 2026-11-22) and the top-level frame reads `Object.<anonymous>`, including guest/frozen stack hooks. In `err.stack`, line-1 columns sit right of the source by the wrapper prefix and anonymous functions read V8's `eval` (Node: no name); the fatal report prints Node's form (`process.md` "Fatal error stderr bytes"). The factory's `name` is `Object.<anonymous>` (Node `''`, visible through a sloppy `arguments.callee` or a guest `CallSite.getFunctionName()`). Columns on a line holding `import()` or a computed global write (`globalThis[k] = …`) move by rifty's rewrite; a `Function` reference keeps them, and V8 messages name `Function` (`Function.foo is not a function`, as Node). A one-line (minified) CJS bundle's frames all sit on line 1, so a source-map consumer (source-map-support, an error reporter) maps them to a wrong original position. The fatal report also projects a guest `Function`/`eval` whose `//# sourceURL` names a loaded module (its line-1 columns move by that module's prefix). The module function's text (`arguments.callee.toString()`) starts `function(exports,require,module,__filename,__dirname){` on the source's first line (Node `function (exports, require, module, __filename, __dirname) {` and a newline), and a leading `-->` comment reads `//>` there (ADR-0450 2026-11-22 N3; the file loads as in Node, entry row `first-line-html-close`). `backlog/runtime-js/cjs-wrapper-stack-positions` |
| ESM stack positions | ⚠️ | Untransformed `.mjs`/`.js` ESM frames are shifted by the loader rewrite (measured +5 lines nested, +7 top-level with the column changed; the offset depends on module shape — a lone top-level `throw` is +5, column kept), name the bare module path instead of Node's `file://` URL, and top-level frames read `eval`. Tracked in `backlog/runtime-js/esm-stack-positions` |
| CJS wrapper `arguments` | ✅ | Node's five `(exports, require, module, __filename, __dirname)`; rifty's loader helpers are closed over, not arguments. Parity `node-file-parity` row `entry-facts` |
| Module code's own `//# sourceURL=` | ⚠️ | The loader appends its own `sourceURL` after module code, so a module's own comment does not name its frames (Node: the own name; measured for CJS). Host-realm `vm` scripts honour it (ADR-0450). Tracked in `backlog/runtime-js/loader-guest-source-url-override` |
| ESM cycles (mutating exports visible) | ⚠️ | Live mutating exports, evaluation order and one-time bodies match Node; a TDZ read throws `ReferenceError` naming the export key or the exporter's local (Node: the importer's local name). A cycle member is done when its cycle root is: an importer from outside the cycle, a later `import()` or `require()` waits for the root and fails with its error (parity `modules/esm-cycle-root-async`). Tracked in `backlog/runtime-js/esm-module-job-graph-parity` |
| ESM load and link failures | ⚠️ | Which error an `import()` fails with follows Node's link order (imports in source order, an unresolvable one at its place), whatever order TS/JSX preparations finish in, for every root and every later `import()`/`require()`; a module that threw when evaluated still links, and a top-level-await rejection fails waiting importers at once, before the module's own `import()`s (ESM graph matrix: 30 shapes × failures × every preparation order, `pnpm test:esm-graph-matrix`; parity `modules/esm-preparation-errors`, `modules/esm-evaluation-rejection-order`). An `import()` of a module another graph prepares evaluates after that graph, as Node. Differs: with two failing modules in a cycle, a re-import can report the other module's error (Node keeps part of the failed graph linked; `backlog/runtime-js/esm-module-job-graph-parity` residual 7); an `import()` of a module a slower graph reaches later evaluates first (residual 5); error texts (residual 2). |
| CJS → ESM outer + namespace identity | ✅ | `default` and `module.exports` are the exact CJS outer; one namespace per loaded record; rifty coherent invalidation replaces record + namespace together. Parity: `modules/cjs-esm-namespace`, `modules/cjs-cycle-import-of-inflight` |
| CJS → ESM named exports + reflection | ⚠️ | Names and ordinary recursive re-exports come from pinned static analysis, computed runtime keys stay absent, values snapshot into one stable namespace, and missing named edges fail before module effects. An ESM target behind `module.exports = require(...)` stays a loud gap; property descriptors remain ordinary null-prototype object descriptors rather than Module Namespace exotic descriptors. Tracked in `backlog/runtime-js/cjs-esm-static-named-exports` |
| CJS ↔ ESM interop (`require(ESM)`) | ⚠️ | Node 24 synchronous plain-JS graphs: shared live namespace, cached default/`__esModule` facade, `"module.exports"` override, transitive-TLA preflight (`ERR_REQUIRE_ASYNC_MODULE`), live ESM cycles, direct cross-format cycle errors with ordinary CJS partial back-edges preserved, and import-race errors (ADR-0348). Explicit `.mjs`, `"type":"module"` `.js`, and syntax-detected `.js` are eligible; extension/index fallback stays CJS-only as above. Async-transformed TS/TSX/JSX, Node CLI opt-out/trace flags, and public `require.cache` are outside this claim and stay loud/separately tracked. `process.features.require_module === true` on every host (the isolate guest too since 2026-12-07; no `--no-require-module` mode). The returned object's printed shape is not Node's namespace (row "ES module resolution and shapes Node differs on"). |
| `require.cache` module records | ⚠️ | One object shared by every `require`: keys are the loaded CommonJS filenames, values their `module` records; `delete require.cache[k]` makes the next `require` load a fresh record, an assigned entry is returned as is (Node `Module._load`). Parity `node-file-parity` rows `entry-facts`, `require-cache-reload`. Not Node's: ES modules loaded by `require(esm)` are absent; self-import from a failed `require` throws `module-loader.cjs-import-job-failed-require`; `loader.invalidate()` is a stronger rifty HMR contract. `backlog/runtime-js/require-cache-module-record-surface` |
| ESM `import` of `.ts` / `.tsx` | ✅ | An injected async `transformSource` hook runs before the AST ESM pass. Node parity injects exact host `esbuild@0.28.0` and compares cross-file TS syntax and standard decorators with `tsx`; runtime-js owns no transform provider (ADR-0052/0316) |
| tsconfig `paths` aliases | ✅ | Explicit `paths` map (ADR-0066), or `await preloadTsconfigPaths()` then `autoDiscoverTsconfigPaths: true` (ADR-0170/0382: nearest config, extends, JSONC, baseUrl). Unprepared discovery throws `TSCONFIG_NOT_READY` |
| `require()` of TS/TSX/JSX | ❌ | CJS-scoped `.ts`/`.tsx` throws `NotImplementedError('module-loader.ts-via-require')`; ESM-scoped transformed source also stays loud because ADR-0052's provider contract is async. Load it through `import()` instead |
| `require.resolve` | ⚠️ | A bare builtin name returns the `node:`-prefixed id (`require.resolve('fs')` → `'node:fs'`; Node `'fs'`). Tracked in `backlog/runtime-js/require-resolve-bare-builtin-id` |
| `require.extensions` / `module._compile` | ⚠️ | Local and `createRequire` views share one table with Node's `.js`/`.json`/`.node` default surface. Cache publication precedes accessor reads; explicit CJS files use the longest truthy registered basename suffix, then the current `.js`; hooks override JSON/text handling and replacement source resolves relative to its compile filename (ADR-0294; parity `modules/require-extensions-*`). The default `.node` hook loudly rejects native addons but remains replaceable. Dynamically registered suffixes are not extensionless resolver candidates (tracked in `backlog/runtime-js/require-extensions-extensionless-resolution`). Replacing `.js` owns a separately cached CJS projection before package-type/syntax ESM classification, even beside a loaded/in-flight import; delegating to the captured default re-enters the ESM job. Explicit non-`.js` ESM files bypass CJS hooks. |
| `import.meta.url` | ✅ | File URL for the resolved ESM module id; supports `new URL('./x', import.meta.url)` |
| `import.meta.resolve(spec)` | ✅ | Real loader resolution (v20.6, sync). Any ASCII-cased `node:` specifier is returned verbatim (not validated at resolve time); files → canonical `file://<abs>`; a bare/relative miss throws the resolver's `MODULE_NOT_FOUND` (Node returns the URL for an absent relative file — `backlog/runtime-js/import-meta-resolve-node-results`). Was a stub returning a wrong `file://` URL for bare specifiers |
| `import.meta.resolve(spec, parent)` | ✅ | Ignored without `--experimental-import-meta-resolve`, as in Node 24. With it (a `fork`/`Worker` child's `execArgv`): a string or URL `parent` is the base (Node's URL join for relative specifiers, the parent's directory for packages); a non-string/URL is `ERR_INVALID_ARG_TYPE`, an unparsable parent `ERR_UNSUPPORTED_RESOLVE_REQUEST` (relative) or `ERR_INVALID_URL` (bare); package resolution from a non-`file:` parent throws `NotImplementedError('module.import.meta.resolve.parent')` (ADR-0449; Node throws `ERR_INVALID_URL`/`ERR_UNSUPPORTED_RESOLVE_REQUEST` there). — `backlog/runtime-js/import-meta-resolve-node-results` |
| Import attributes (`with { type: 'json' }`) | ❌ | Deferred until needed |

## Known limitations (M2)

- Identifier rewriter for live bindings is AST-based (acorn + one scope model — ADR 0009,
  Correction 2026-12-09). Since 2026-12-09 an imported name in an ES module (`.mjs` entry, imported
  module, `require(esm)`) resolves as in Node v24.16.0: local bindings shadow it by ECMA-262 scope
  rules (parameters, `var` in any nested block, `let`/`const`/class/function, `catch`, class and
  function-expression names, static blocks); an import starting a line after a line without `;`
  stays its own statement; a call or tag through an import passes no receiver. A write to it: row
  "ESM import binding writes" ❌. Generated corpus (123 767 rows over 4 import kinds, every value
  from live Node, the writes mapped as that row declares): parity
  `modules/esm-import-binding-corpus-{mjs,require}`, isolate `esm-files.test.ts` (24 slices),
  browser hosts `node-file-parity` rows `esm-import-binding-corpus-sample*` (a sample covering
  every axis value). Not Node's: ⚠️ a V8 message naming an import (`x()` of a non-function) names the
  rewrite (`(0 , __m0(...).x) is not a function`; Node `x is not a function`;
  `backlog/runtime-js/esm-import-binding-message-names`); ❌ a direct `eval` in an ES module does not
  see imports (`ReferenceError: x is not defined`;
  `backlog/runtime-js/esm-direct-eval-import-bindings`); strict-only rows (`n.x = 5`, mapped
  `arguments`, a function expression's own-name write) follow the "ESM module code strict mode" row.
- Function-constructor `import()` routing is loader-scoped (ADR-0171 and its
  §Corrections 2026-12-07): every CJS/ESM module of a realm sees one `Function` value
  (`===`, `instanceof`, Map keys across modules as in Node; parity
  `modules/function-identity-across-modules-*`; host rows on the isolate (CJS), Workbench and SDK),
  native `name`, `length`, prototype chain. `import()` in source built by a `Function` at exactly
  these shapes in a module — the rows of parity `modules/function-import-base-across-modules`
  (e.g. `new Function(…)`, `Reflect.apply(Function, …)`) — resolves from that module, as Node
  resolves it from the module whose code calls the constructor. Any other spelling (computed
  member `Function['call']`, optional chain, bind as tag, compositions) is the ceiling below.
  ❌ Any other path to the constructor with an `import()`-bearing body — a `Function` passed
  from another module, an alias (`const F = Function; new F(src)`), `(0, Function)(src)`,
  a stored `Function.bind(…)`, `class extends Function` (`super(src)`), `new Function(…)` inside
  an ES module's direct `eval`, an aliased `Reflect` method — the built function's `import()`
  rejects with `NotImplementedError('module-loader.function-constructor-passed')` where Node
  resolves it. Before 2026-12-07 every such construct call running in the module that writes
  `Function` resolved as Node (a class, not a list: ADR-0171 §Corrections); passed values and a
  stored `bind` called in another module resolved silently against the wrong module. A body without
  `import` runs as in Node through any path. Tracked in
  `docs/backlog/runtime-js/function-constructor-passed-import-base.md`.
  ❌ The module `Function` is not the host constructor: `fn.constructor === Function`,
  `Function.prototype.constructor === Function`, `new Function('return Function')() === Function`,
  `vm.runInThisContext('Function') === Function` and `Object.getPrototypeOf(AsyncFunction) ===
  Function` are `false` (Node `true`); `String(Function)` is `function () { [native code] }`
  (Node `function Function() { [native code] }`); reading
  `globalThis.Function` hits the directed global-Function ceiling below (its message says the
  module reads it). Tracked in `docs/backlog/runtime-js/function-host-constructor-identity.md`.
  Code that uses a host constructor pre-captured outside the rifty module-loader context
  has no trustworthy module base and is not claimed.
  ⚠️ `Reflect.construct(Function, [body], O)` with an `import()`-bearing body gives the function
  `Function.prototype`, not `O.prototype` (Node `O.prototype`; a body without `import` as Node).
  Tracked in `docs/backlog/runtime-js/function-routed-construct-new-target.md`.
- Derived host constructors (`fn.constructor`, `Function.prototype.constructor`,
  and similar `.constructor` paths) used to compile source that statically
  contains `import` throw
  `NotImplementedError('module-loader.function-constructor-derived-host')`.
  Routing them without mutating the host `Function.prototype` needs a future
  realm/prototype membrane. Tracked in
  `docs/backlog/runtime-js/function-constructor-derived-host.md`.
- Runtime-built `Function` sources that combine routed `import()` with nested
  `Function`, `with`, or eval dynamic scope throw
  `NotImplementedError('module-loader.function-constructor-dynamic-scope')`.
  Node's `import()` is syntax, while rifty's routed helper would otherwise be a
  user-shadowable identifier in dynamic scope or fall through to a host/global
  nested constructor. Tracked in
  `docs/backlog/runtime-js/function-constructor-dynamic-scope.md`.
- CJS/ESM modules containing mutations of the global `Function` binding/property
  (`Function = ...`, `globalThis.Function = ...`, `globalThis["Function"] = ...`,
  statically tracked aliases of `globalThis`/`global` (direct assignment,
  CJS sloppy implicit assignment,
  object/array destructuring, default parameters), computed `globalThis[...]`
  Function-like mutations (including dynamic computed keys) or use-as-constructor
  reads of a key folding to `'Function'` (`"Fun" + "ction"`), `delete globalThis.Function`,
  `Object.defineProperty(globalThis, "Function", ...)`,
  `Object.defineProperties(...)`, `Object.assign(globalThis, ...)`, `Reflect.set(...)`,
  `Reflect.get(globalThis, ...)` when used as a possible constructor, `Reflect.deleteProperty(...)`,
  `Reflect.defineProperty(...)`, `__defineGetter__` /
  `__defineSetter__`,
  etc.) throw directed `NotImplementedError`s instead of mutating the browser host
  constructor, deleting it, or silently mixing routed and replaced constructors:
  `module-loader.cjs-global-function-assignment` / `module-loader.esm-global-function-assignment`.
  A single-key write/define/delete whose computed key does not fold (Symbol
  consts, parameters, for-in keys — vitest, undici) loads and runs as in Node;
  the key is checked when V8 coerces it and throws the same ceiling at that
  write only when it is `'Function'` (earlier statements have run; `??=`/`||=`
  throw even where Node would skip the write). `fn.toString()` and stack
  columns of such a line show the loader's key-check helper (ADR-0444).
  A computed read of a tracked global called or constructed with such a key
  (`new global[k](…)`, `global[k](…)`, `global[k]?.(…)`, `global[k].call|apply|bind(…)`
  — es-abstract `IsDetachedBuffer`, typed-array-length/-byte-offset/-byte-length)
  loads and runs as in Node; a key that is `'Function'` at runtime throws the
  same ceiling at that read (Node constructs). Still rejected at load: a called
  alias or destructured binding of such a read (`const C = global[k]; new C()`),
  `Reflect.get(globalThis, k)` called, `global?.[k](…)`; a module holding such a
  read and `with` or any call of the identifier `eval` (either can shadow the key
  check) throws `module-loader.{cjs,esm}-dynamic-function-scope` at load, where
  Node runs the module (a conservative rule: no exception for `eval?.()`,
  `eval(...a)` or a local `eval` bound to another function). V8 messages, stack
  columns and `fn.toString()` of that line show the helper
  (`global[__riftyGlobalKey(...)] is not a constructor`, Node `global[k] is not a constructor`;
  `backlog/runtime-js/global-key-rewrite-visible`).
  Tracked in `docs/backlog/runtime-js/cjs-global-function-assignment.md`.
  ❌ False positive: a non-literal `Object.assign(globalThis, src)` rejects the
  module at load even in a branch that never runs — `fetch-blob@3.2.0`
  `streams.cjs`'s `if (!globalThis.ReadableStream)` polyfill, so
  `node-fetch@3.3.2` cannot load (Node loads it). Tracked in
  `docs/backlog/runtime-js/object-assign-global-nonliteral-load-time-false-positive.md`.
- A direct, unshadowed `eval` with a statically known string containing ordinary
  `import()` syntax is routed through the constructing module's collision-free
  lexical import helper; a returned importer keeps that VFS-relative base when
  invoked later. Indirect, aliased, global/computed, nested-eval, `with`, and
  other dynamic-scope eval forms whose known text touches `Function` or `import`,
  or modules that combine `with` dynamic scope with routed lexical `Function`, throw
  `module-loader.cjs-dynamic-function-scope` /
  `module-loader.esm-dynamic-function-scope`; those dynamic scopes can replace
  the binding at runtime, which the static routing transform cannot preserve
  without an isolated global realm.
- The package-tooling hard-ceil goal is scoped to the documented static
  Function/eval/import patterns above. Proof-complete detection for every
  JavaScript metaprogramming alias shape, including dynamically composed
  derived-constructor or eval bodies, is explicitly deferred to
  `docs/backlog/runtime-js/function-constructor-exhaustive-metaprogramming-ceiling.md`;
  until then, new escapes found by parity/conformance must either be routed or
  promoted to a directed `NotImplementedError` before being claimed as supported.
- ❌ A module whose only `Function`/`global`/`globalThis` tokens are spelled with
  `\u` escapes (`\u0046unction`) skips the whole Function guard: its lexical
  `Function` is not routed (`import()` reaches the host) and a called
  `\u0067lobal[k]` hands out the host constructor. Tracked in
  `docs/backlog/runtime-js/function-routing-prefilter-escaped-identifiers.md`.

### `node:vm` — engines + ES2023-vs-V8 divergences

| Tier / SDK selection | Engine | Observable behavior |
|---|---|---|
| Generic runtime default | quickjs | Real realm, existing QuickJS limits below |
| No-COI toolchain default / `vmEngine: 'rewrite'` | rewrite ⚠️ | No WASM preload; direct eval may write host globals, host globals visible, host `instanceof` true |
| No-COI toolchain `vmEngine: 'quickjs'` | quickjs | WASM loaded at boot; real realm, existing limits below |

SDK selection survives restart; capability report labels the rewrite row
`degraded`. ADR-0383 changes this tier's default; it does not claim vm security.

`node:vm` is a compatibility surface, not a security sandbox. Two engines, selectable via
`vmEngine` option / `__RIFTY_VM_ENGINE` (env or global; precedence: explicit > env > global >
default):

- **`quickjs` (generic default; no-COI explicit opt-in)** — runs context code in a REAL QuickJS-WASM realm with a two-way
  membrane. Gains over the old rewrite engine: cross-realm identity (a returned guest array/object
  is `instanceof Array/Object` FALSE but `Array.isArray` TRUE and its prototype methods work, both
  directions — a seeded host array/object also carries its methods in the guest); direct `eval(...)`
  is realm-isolated (no host leak); real global-object semantics (non-writable intrinsics,
  non-configurable `var`/function bindings, pre-declared lexical intrinsics, writable `globalThis`,
  user `var eval`, `"use strict"` undeclared-write `ReferenceError`).
- **`rewrite` (loud opt-in floor)** — the host-realm `with(proxy) + eval(AST-rewrite)` engine; emits
  ONE stderr warning per process when used. Native-V8-leaning where QuickJS diverges (below), but
  carries the rewrite fragility class (ADR-0142) — it is the floor, not the default.

Shared, faithful on both engines: writes from context code (assignments incl.
compound/update/destructuring, `var`/function declarations incl. statement-position destructuring
`var`, for-in/of targets, `delete`) land on the context; top-level functions hoist; declaration
statements keep Node's empty completion value; a declared `var` stays readable after the run and in
later runs. Unsupported
execution controls (`timeout`/`displayErrors`/`cachedData`/`contextExtensions`/…) throw loudly.
`createContext` accepts Node's `name` metadata. The default QuickJS engine enforces
`codeGeneration.strings: false` and `codeGeneration.wasm: false`; the rewrite opt-in throws loudly
for either false policy instead of claiming isolation it cannot enforce. `origin` and
`microtaskMode` remain loud gaps. `vm.constants` is Node's data (parity `vm/constants`);
`createContext` / `runInNewContext` / `Script#runInNewContext` with `DONT_CONTEXTIFY` (a fresh,
non-contextified global — jsdom's window) throw `NotImplementedError('vm.createContext.DONT_CONTEXTIFY')`:
both engines contextify a given object and never hand out a realm's own global (ADR-0464);
`createContext` validates `name` first, as Node. ❌ `runInNewContext` / `Script#runInNewContext`
ignore `contextName` / `contextOrigin` / `contextCodeGeneration` (invalid values run;
`contextCodeGeneration: { strings: false }` is not enforced, Node throws `EvalError`), and with
`DONT_CONTEXTIFY` the ceiling replaces Node's `ERR_INVALID_ARG_TYPE` for those, `filename` and
offsets — `backlog/runtime-js/vm-run-in-new-context-options`.

Gap (❌, both engines by code reading, `backlog/runtime-js/vm-context-arg-validation`): a non-object or
non-contextified context arg throws a `TypeError` without Node's `ERR_INVALID_ARG_TYPE` code, and
`runInNewContext`/`createContext` with a primitive throw `Object.defineProperty called on non-object`.

QuickJS contexts share both disposal symbols with the outer runtime, including
registry keys on Chromium 108 and unique preloads. Passed plain objects carry own
disposer methods (data properties), so `events.addAbortListener()` and
`fs.mkdtempDisposableSync()` handles can be disposed inside the context.
A synchronous disposer called on a seeded receiver sees that receiver's own
enumerable data changes. Its direct writes and deletions survive return or throw.
Top-level disposable seeds refresh those fields between runs, including the run
that removes the last disposer. A retained guest callback refreshes the two methods
and direct fields of the last run's top-level disposables before it executes,
then writes direct changes back on return or throw. A callback invoked by a
disposer synchronizes just that receiver. These rules exclude generic method
receivers, nested mutations, prototype methods such as
`FileHandle`'s, accessors or general symbol-keyed writes. The Promise crossing
limit above still applies.

QuickJS copies top-level bindings before each run and writes guest changes back afterwards.
Other callback writes depend on a later sweep.
Each distinct inbound object or function retains one seed for the context's lifetime.

- ❌ [Cached ordinary objects](../../backlog/runtime-js/vm-quickjs-stale-host-fields.md)
  can hide between-run host changes, even to existing fields. The sweep can write stale
  values back to the host. A retained callback can still update a guest alias after
  its last top-level binding has been replaced. The former host object can stay stale
  (measured count `1` vs Node's `3`). The replacement receives the update immediately.
- ❌ [First exposure of guest data](../../backlog/runtime-js/vm-membrane-guest-accessor-reads.md)
  can read a guest array index getter or `Symbol.toStringTag`. Calling a host disposer
  moves that read into the first call, even when the method ignores the field.
  Node reads neither getter.

Two gaps (❌, `backlog/runtime-js/vm-quickjs-seed-readonly-and-brand`): a seeded object with a
non-writable enumerable data property at any depth (e.g. `{ p: process }` via `process.release.name`)
runs the code, then the post-run sweep throws `TypeError: Cannot assign to read only property …`
(result lost, side effects kept); a seeded object's symbol-keyed `Symbol.toStringTag` brand is not
copied (`[object Object]`, Node `[object <tag>]`).

**ES2023 (QuickJS) ≠ V8 residual divergences** (default engine; each verified vs real Node, pinned
by conformance + parity cases; workaround = the `rewrite` opt-in, which is V8-correct for these):

1. **`function undefined(){}` redeclaration error TYPE** — V8 raises an early `SyntaxError`; QuickJS
   raises the spec-literal runtime `TypeError` (`cannot define variable 'undefined'`). `let
   undefined = …` (lexical) matches V8 (`SyntaxError`) on both.
2. **Explicit `var x = undefined` initializer not propagated** — Node copies `x` to the sandbox
   (`Object.keys` ⇒ `["x"]`); the QuickJS post-run sweep cannot distinguish `var x = undefined` from
   a declaration-only `var x;` (same `undefined` value + non-configurable binding), so both skip.
3. **Sandbox key ENUMERATION order** — V8's contextify setter yields hoisted functions first then
   source order; the QuickJS sweep walks the guest global in creation order (vars → functions → bare
   assignments). `Object.keys` order of a contextified sandbox is V8-internal, not a spec guarantee.
4. **`delete` of a context `var`/function** — in the real realm a top-level `var v`/`function` is a
   non-configurable global binding, so `delete v` is a no-op (`v` survives, sandbox keeps `v`); V8's
   contextify reports the binding gone (`Object.keys` ⇒ `[]`, `v` undefined).

Recorded: ADR-0142 (node:vm dual-engine — QuickJS real realm default, hardened-rewrite loud
opt-in; supersedes ADR-0138, which had recorded the rewrite direct-eval leak as permanent).

#### `node:vm` script offsets (ADR-0450)

| Behavior | Status | Notes |
|---|---|---|
| `runInThisContext` / `new Script(…).runInThisContext()` with `lineOffset` / `columnOffset` | ✅ | Node's int32 validation; `.stack`, guest `Error.prepareStackTrace` CallSites (line/column/enclosing getters, `toString`) and default rendering show Node's positions: every line + `lineOffset`, physical line 1 + `columnOffset`, unclamped (≤ 0 getters null, zero omitted). Parity `vm/run-in-this-context-offsets{,-callsites,-async}` + Chromium browser-unit `vm-script-offsets.spec.ts` |
| Script whose code has its own `//# sourceURL=` / `//@ sourceURL=` (any offsets) | ✅ | Named by it as in Node (last valid comment, as V8 parses it), also when evaluated inside a stack hook or a formatter's getter: line/column/`toString` without offsets, enclosing getters with them. Parity `vm/run-in-this-context-own-source-url{,-in-hook}` + Chromium browser-unit |
| Offset validation on `runInContext` / `runInNewContext` / `compileFunction` | ✅ | `ERR_INVALID_ARG_TYPE` / `ERR_OUT_OF_RANGE`, Node's order (`compileFunction`: `columnOffset` first) |
| `options.filename` type validation | ❌ | Not validated: a non-string `filename` runs the script under `String(filename)`, a null-prototype object throws a bare `TypeError` (Node: `ERR_INVALID_ARG_TYPE` `The "options.filename" property must be of type string`, checked before the offsets). Tracked in `backlog/runtime-js/vm-options-filename-validation` |
| Non-zero offsets in `runInContext` / `runInNewContext` | ❌ | `NotImplementedError('vm.runInContext.lineOffset' \| 'vm.runInContext.columnOffset')` |
| `Script` built with offsets run by `runInContext` / `runInNewContext` | ❌ | `NotImplementedError('vm.Script.lineOffset' \| 'vm.Script.columnOffset')` |
| Non-zero offsets in `compileFunction` | ❌ | `NotImplementedError('vm.compileFunction.lineOffset' \| 'vm.compileFunction.columnOffset')` |
| `Error.prepareStackTrace` once an offset script ran | ❌ | An accessor (Node: data property); reading back after assigning a function yields a wrapper delegating to it, after a non-function the default (Node: the assigned value) |
| Owner bypass: `delete Error.prepareStackTrace`, an error formatted inside a hook, stack overflow | ❌ | Offset frames show the encoded identity `rifty-vm://<lineOffset>/<columnOffset>/<escaped filename>` until the next offset script (never a plausible `file:line:col`) |
| `eval` / `new Function` called inside an offset script | ❌ | Eval origin shows the encoded identity without position (Node: `eval at f (file:line:col)`). Tracked in `backlog/runtime-js/vm-host-realm-frame-naming` |
| Host-realm frame shape (any offsets) | ❌ | Eval frames: top level `at eval (…)`, `isEval()` true, `getFileName()` undefined (so with an own `sourceURL`, `getFileName() \|\| getScriptNameOrSourceURL()` is that name; Node: the filename), `getEvalOrigin()` = filename. Tracked in `backlog/runtime-js/vm-host-realm-frame-naming` |
| Default `displayErrors` decoration | ❌ | Absent on errors thrown synchronously out of `runInThisContext` / `Script`. Tracked in `backlog/runtime-js/vm-display-errors-decoration` |
| Zero-offset filename omitted, or not a valid `sourceURL` (whitespace) | ❌ | Frames show `<anonymous>` (Node: the filename / `evalmachine.<anonymous>`); the omitted-filename frame nests `eval at <anonymous>` around rifty's own `vm/index.ts` path. Tracked in `backlog/runtime-js/vm-host-realm-frame-naming` |
| Frozen `Error` (non-configurable `stackTraceLimit` / `prepareStackTrace`) | ❌ | `NotImplementedError('vm.runInThisContext.frozenError')` for an offset script or code that spells `sourceURL` (Node runs both); other code runs |

#### `Error.prepareStackTrace` and `stack` text (ADR-0581)

Every realm rifty creates (isolate guest, kernel Node workers incl. worker_threads and no-COI children, the no-COI toolchain owner that runs `node` in place, the REPL worker); the in-process host is Node's own realm. Carrier: `tests/browser-unit/fixtures/stack-hook-programs.ts` vs live Node v24.16.0 on the COI Workbench, the no-COI SDK and the isolate guest (pins: `node-file-pins.json`).

| Behavior | Status | Notes |
|---|---|---|
| Default `Error.prepareStackTrace` | ✅ | Node's `ErrorPrepareStackTrace`: data property (writable, non-enumerable, configurable), strict, length 2, Node's source text, in Node's key order of `Error`; `Error.prepareStackTrace(err, callSites)` = the stack with Node's header. A reused no-COI realm gives each in-place `node` process Node's starting slot and `stackTraceLimit` (every attribute); one that cannot be put back (a frozen, sealed or non-extensible `Error`) keeps the program's status and effects and the realm is replaced for the next command; within one shell line a later in-place `node` after that runs in the frozen `Error` when only attributes or extensibility were lost (as main) and is refused (`NotImplementedError('no-coi.nodeAfterRetiredRealm')`) when a slot's value was (Node: a fresh process) |
| Stack header read on first `stack` read | ✅ | `name`/`message` set after `super()` or before the first read appear, fixed after it; `Error.captureStackTrace(obj)`; `Error.prototype.toString` / an own `toString` ignored |
| `Name [CODE]: message` header of Node's errors | ✅ | Errors of rifty's copies of Node's sources (`url`, the isolate's `TextDecoder` / `Blob`) carry the realm's one `kIsNodeError`. Hand-written rifty errors keep `TypeError: …` (isolate-host.md "Node errors rifty throws") |
| A guest hook: assign, chain to the default, restore | ✅ | Read back as assigned, receiver `Error`, CallSites, throws propagate; stackback@0.0.2 |
| No function in `Error.prepareStackTrace` at a stack's first read (deleted, a non-function, an accessor returning one, emptied after the error was built, a locked slot, a frozen, sealed or non-extensible `Error`) | ❌ | Node's default keeps formatting. rifty: V8's own format for every error — on Chromium 148 and the isolate the current `name` with the message as of construction (rifty's copies of Node's errors: `TypeError: <message>`, no `[CODE]`; a message set after `super()`: none), on Chromium 108 the current message; a hook assigned after the error was built is still called. On the isolate Blob, `EventTarget` and `AbortSignal` errors had `[CODE]` there on main (an eager stack; the manager's decision A, ADR-0581: the one lazy route found, a per-error own `stack` accessor, is observably not V8's). After an offset script a non-function formats with Node's default (read-back: the ADR-0450 row above), while `delete` removes the accessor until the next offset script re-installs it (`typeof Error.prepareStackTrace` then `'function'`, Node `'undefined'`) |
| A bound function or a Proxy as `Error.prepareStackTrace` | ❌ | Not called before any offset script (V8 without Node's callback calls plain functions only): V8's own format |
| `TextDecoder` / `Blob` argument errors on the browser hosts (COI, no-COI) | ❌ | The browser's own classes, not Node's `HideStackFramesError`: after `delete Error.stackTraceLimit` `stack` is `undefined` (Node: the coded header, no frames), an accessor limit's setter is not called (Node: twice), the top frame is the caller (Node: `new TextDecoder`). The isolate guest is Node's. Pinned `stack-hide-frames-limit-deleted` |
| Frame capture order of rifty's `url` errors | ❌ | The message is built before `super()` (ADR-0581 Decision 3, A), so frames are captured after the message's guest reads: `require('url').format(fn)` with a `fn.name` getter setting `Error.stackTraceLimit = 0` gives one stack line (Node: 10). Pinned `stack-url-capture-order` |
| A getter as `Error.prepareStackTrace` | ❌ | Read once per format (Node twice: creation realm, then main realm); a getter that throws on its second read does not throw |
| Chromium 108: `Object.getOwnPropertyDescriptor(err, 'stack')` | ❌ | Formats the stack then (V8 10.8; Node and Chromium 148: on the read), so a message set afterwards is missing from the header |
| `vm` contexts of the no-COI rewrite engine (ADR-0383) | ❌ | Share the host's `Error`: `typeof Error.prepareStackTrace` is `'function'` in a new context and a context's assignment is the host's (Node: `'undefined'`, local) |
| Source-map branch of the default (`--enable-source-maps`, `process.setSourceMapsEnabled`, `module.setSourceMapsSupport`) | ❌ | The default never maps frames; the two functions are absent (`TypeError: … is not a function`), tracked in `backlog/runtime-js/process-module-loader-surface` |

- The in-Worker VFS is in-memory only (M4 adds OPFS).
- A `.ts`/`.tsx` module that classifies as CJS (its nearest package scope is not `type:module`) cannot be `require()`d: `transformSource` is an async caller-injected contract and a synchronous `require()` cannot await it (ADR-0052 D1 alt-C). It throws `NotImplementedError('module-loader.ts-via-require')` rather than feeding raw TypeScript to `new Function`. A `.ts` under a `type:module` scope loads as ESM via `import()`, where the injected transform runs.
- **TS-on-import coverage:** `import type`, inline `type` imports, `const enum`, `interface`, `enum`, `satisfies`, and standard decorators all lower before the AST pass. Parity cases: `modules/ts-effect-syntax-cross-file`, `modules/ts-graph-cross-file`, and `modules/ts-standard-decorator`, all head-to-head against `tsx` with exact host `esbuild@0.28.0` injected on the rifty side. Legacy `experimentalDecorators` semantics are a distinct tsconfig-driven mode and are not claimed by the standard-decorator case.
