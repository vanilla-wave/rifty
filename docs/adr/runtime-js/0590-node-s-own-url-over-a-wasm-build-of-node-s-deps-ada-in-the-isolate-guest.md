# ADR 0590: Node's own URL over a wasm build of Node's deps/ada in the isolate guest

Status: Accepted — manager decisions 2026-12-07 (S3 lazy; B; the `exec` floor moves), not the user's choice
Date: 2026-12

> TL;DR: in the isolate guest `URL`/`URLSearchParams` are Node v24.16.0's `lib/internal/url.js`,
> unedited, over Node's `deps/ada` (ada 3.4.4) built to wasm, installed before the runtime loads; the
> engine starts at the first parse, its module shipped raw-deflated and inflated by the guest's
> zlib.wasm. Browser hosts unchanged.

## Context

Both were ceiling throwers in the guest (ADR-0557 §5), and runtime-js captured them `undefined` at
load (`backlog runtime-js/isolate-web-globals-captured-at-load`: `pathToFileURL`, `createRequire('file:')`,
`import('file:')` leaked `URLConstructor is not a constructor`). Seam proven earlier: a real `URL`
installed before the runtime makes every captured-at-load `URL` row equal Node with no runtime change.

Engine options, fuzzed beyond WPT against live Node v24.16.0 (2026-12-07; 100 000 structured parses +
100 000 setters, ASCII hosts):
- S1 whatwg-url 15.1.0 (+ tr46 or an `ada::idna` port): 7 013 parses and 726 setters differ — ada's own
  behaviour, not the spec's (a relative input against an opaque-path base when `#` is anywhere in it;
  `hostname = ''` on `foo:/a` stays `foo:/a` in Node, `foo:///a` in whatwg-url: silent); tr46 differs
  on 388 / 7 905 IdnaTestV2 hosts (Bidi). Equality only as far as the fuzz reaches.
- S2 hand port of ada to JS: ~8k lines C++, equality only by testing.
- S3 Node's `deps/ada/ada.cpp` to wasm: Node's source, so equal by construction; measured 0 / 886 WPT,
  0 / 7 905 IdnaTestV2, 0 / 100 000 parses, 0 / 100 000 setters.

## Decision

1. **Engine (S3).** `tools/publishing/ada-wasm/`: `ada.cpp` from the Node v24.16.0 tarball (sha pinned
   in zlib's `sources.json`) + `node-url-binding.cpp` (a C ABI over `ada::url_aggregator`, what
   `src/node_url.cc` calls), wasi-sdk 34, binaryen 133 `-Oz`, `-fno-exceptions`, no URLPattern, a
   wasm32-wasip1 reactor. `pnpm ada-wasm:rebuild` (toolchain) → `ada-wasm:generate`; `sources.json`
   pins inputs, toolchain and the wasm sha256. CI needs no toolchain: `check:ada-wasm-drift` (static
   stage) inflates the shipped bytes to the pinned sha256 and checks module text, binding source,
   licence and WPT fixtures against `sources.json`; `--rebuild` (toolchain) requires byte equality.
   Licences: ada MIT/Apache-2.0, wasi-libc/libc++ Apache-2.0 WITH LLVM-exception and CC0, Node MIT
   (`generated/LICENSE`, `node.LICENSE`, third-party manifest).
2. **Wrapper.** Node's `internal/url` generated unedited (`pnpm node-url:generate`, drift-checked) as
   `createNodeUrl(primordials, internalBinding, bind, process)`; `URLSearchParams` is Node's JS.
   `internalBinding('url')` (`node-url/bindings.ts`) ports only what `internal/url.js` calls; Node's
   own `fileURLToPath`/`pathToFileURL`/`domainTo*` stay rifty's `url` module (unexported from Node's,
   reached only by name: loud). `createObjectURL` throws `NotImplementedError` (no blob URL store);
   `revokeObjectURL` of any URL does nothing, as Node's of an unknown one.
3. **Load order = the seam.** `node-url/install.ts` is the entry's first import (`sideEffects`), after
   the shim: `globalThis.URL`/`URLSearchParams` exist when runtime-js loads and captures them, so
   `require('url').URL === URL` and the runtime's own uses keep Node's class whatever the guest later
   puts in `globalThis.URL`. What Node's `internal/url` reads from the runtime (`inspect`,
   `querystring`, `Blob`) is bound after the runtime loads, before guest code (`bindUrlRuntime`).
   esbuild renames a bundled class that collides with a free or top-level binding of its name: the
   runtime binds no top-level `URL`/`URLSearchParams` and reaches the global as `globalThis.URL`
   (`bundle-public-names.test.ts`: Node's class prints `URL`, not `URL2`).
4. **Lazy engine (S3 lazy).** Nothing of ada exists until the first call into the binding; a program
   that never parses pays no heap. `exec` startup parses none.
5. **Module text (B).** A 424 KB inline base64 raised the `exec` floor (63 / 80 at 12 MiB, the
   bundle's text charged to the heap limit). The wasm ships raw-deflated (Node v24.16.0's zlib, level
   9, memLevel 4: 317 891 → 121 114 B, 161 KB base64); the first parse inflates it with a zlib.wasm
   instance of its own, dropped after; zlib.wasm's compiled module is shared once per realm with
   `node:zlib` (`zlib-engine` `zlibModule`). The path from `new URL` to the instance reads only
   captured intrinsics (`tools/checks/primordials-only.mjs`), not `require('zlib')` or `Buffer`; no
   zlib load or compile for a program that never parses. Rejected C (the embedder hands a compiled
   module through a new host function: stand-in 259 / 260 at `exec` 12): an embedder-contract change
   for ≤ 64 KB of margin.
6. **The `exec` floor moves.** With B, a sandbox `exec` at 12 MiB is refused about 3 % of runs
   (`stateRefused: 'ERR_ISOLATE_HOST_SANDBOX_RESTORE'`, loud, no guest code ran; 5 / 300, 2026-12-07);
   the documented floor is about 13 (README §API, `measure-edges.mjs`); `runCode` stays about 10.
7. **Memory.** ada's linear memory is outside the isolate heap limit, as zlib's (ADR-0573): the
   worker's RSS ceiling bounds it. An allocation it cannot serve (ada's `operator new` marks it, then
   traps; a trap without the mark is a defect, rethrown) calls the new host function `exhausted`
   (isolate-guest `contract.ts`): the isolate host ends the run as `termination: 'memory'` (or
   refuses a sandbox state op), the guest throws `RangeError`, the engine is dropped and the next
   parse builds a fresh one — nothing half-installed. A first parse whose module text and bytes do
   not fit the heap ends `'memory'` (V8 disposes the isolate for its limit); a stack overflow while
   the engine builds is thrown to the caller, not `'memory'`.

## Consequences

- Every URL answer is Node's: WPT `urltestdata`/`setters`/`IdnaTestV2`/`toascii` + a 4 000-case
  seeded corpus equal live Node via `runCode` and `exec` (`url-wpt.test.ts`); shape, errors, brand
  checks, the runtime's uses before and after the guest replaces the globals: `url-cases.test.ts`.
- Host IDNA in `new URL` is ada's own. Legacy `url.toASCII` (`url.parse` hosts) stops being a gap
  but stays rifty's `to-ascii.ts` over this `URL`: 36 / 6 600 host rows differ from Node, all inside
  the browser hosts' `chromium-residual.json` (`url-legacy.test.ts`).
- Costs (2026-12-07, linux-x64, approximate): `guest.js` +221 KB (gzip +134 KB); first parse
  ~15 ms (zlib already compiled ~13 ms), then ~0.2 ms; 1e5 parses ~3.5× Node. README §Cost.
- Declared gaps, each owned: `util.inspect(url)` prints `URL {}` (`runtime-js/util-surface-completions`),
  `createObjectURL`, rifty `url` module texts (`node-error-code-label`, `fs-path-invalid-arg-type`,
  `node-url-legacy-format-and-helpers`).
- Browser hosts keep the browser's `URL`; the guest still has no ES module loader (ADR-0568).
