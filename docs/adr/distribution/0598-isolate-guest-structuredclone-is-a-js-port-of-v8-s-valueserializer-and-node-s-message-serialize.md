# ADR 0598: Isolate guest structuredClone is a JS port of V8's ValueSerializer and Node's Message::Serialize

Status: Accepted
Date: 2026-12

> TL;DR: in the isolate guest, `structuredClone` is Node v24.16.0's `js_transferable.js` (vendored,
> generated unedited, drift-checked) over a semantic copy of V8 13.6's `ValueSerializer`/
> `ValueDeserializer` and Node's `Message::Serialize`/`Deserialize` in JS, writing a record tree
> instead of bytes; `worker_threads.markAsUncloneable`/`markAsUntransferable`/
> `isMarkedAsUntransferable` are real. Amends ADR-0557 §5: `structuredClone` leaves the ceiling list.

## Context

Unit `distribution/isolate-guest-structured-clone` (deleted on done; its decisions are here, in
compat and CHANGELOG). Both APIs were ceiling throwers; the document-generator probe's stop C
(jsdom 31 at `require`, html-to-docx 2 at load, jose 6 in `new SignJWT`). Probe `docs/backlog/distribution/reference/isolate-guest-structured-clone/`: a generated matrix (2140 rows
during candidate scoring; extended to 3176 rows in `structured-clone-matrix.test.ts` with value
kinds × containers, transfer buffers × lists, argument errors, scenarios: getter order, mutation
during the walk, marks, prototype pollution, resizable-buffer view tracking across all 13 view
constructors, late detached views, `DOMException` shape, non-detaching Wasm checks), Node stable
over 20 plain runs and 20
beside a busy loop. Rows different from live Node on the 2140-row probe matrix: the guest before
2137, core-js-pure 3.51.0 1604, @ungap/structured-clone 1.4.0 2136, realistic-structured-clone 3.0.0
1627, this port (probe) 247.

## Decisions

- 2026-12-10 — the user, in the manager thread 846de647 (recorded by the manager): «ок», to
  «`structuredClone` в isolate — делать? Он откроет jose, jsdom, html-to-docx (5 маршрутов из
  оставшихся семи), но сейчас вне записанной цели. Рекомендую делать, а `crypto.subtle` следом
  отдельно.» So this item is in work (`structuredClone` and `worker_threads.markAsUncloneable` in
  the isolate guest; ADR-0557 §5 amended by its PR); `crypto.subtle` follows as its own unit
  (`distribution/isolate-guest-crypto-subtle`).

## Decision

V8's serializer is C++ (nothing to generate); what it decides is observable from JS: the walk
order, which getters run when, each `DataCloneError` text (`Object::NoSideEffectsToString`), the
transfer-list checks, what a clone's prototype and descriptors are.

1. Vendor Node v24.16.0 `lib/internal/worker/js_transferable.js` (sha256-pinned,
   `tools/publishing/node-transferable/vendor/`); `generate-node-transferable.mjs` checks its
   `require`/`internalBinding` ids and `primordials` (ADR-0574 pattern) and emits
   `guest/structured-clone/generated/`. It supplies the global (argument count, webidl
   `StructuredSerializeOptions` over node-blob's `internal/webidl`) and `setup`'s deserializer
   factory (`require(module)[ctor]`, bound to node-blob's evaluated `internal/blob`/`internal/file`
   and the guest's `DOMException`). Its own `markTransferMode` is not handed out.
2. `transfer_mode_private_symbol` (V8 hides private symbols; a JS symbol would be an own key) is
   io's WeakMap (`@riftydev/io`): Node's `markTransferMode` logic, called by Node's
   classes in the guest (`Blob`, `File`, `URL`, `URLSearchParams`, `DOMException`) and by
   runtime-js's `FileHandle` (`markTransferMode(this, false, true)`, as Node's). The untransferable
   mark is io's existing set (the Buffer pool slab, `ArrayBuffer#transfer` guard).
3. The semantic copy, `guest/structured-clone/`:

| C++ (Node v24.16.0, V8 13.6) | JS |
|---|---|
| `Message::Serialize`: transfer-list checks, `WriteValue`, detach, `Finish` (`kClone`, then data) | `install.ts` `nativeStructuredClone` |
| `ValueSerializer::WriteObject`/`WriteJSReceiver`/`WriteJSObject`/`WriteJSArray`/`WriteJSError`/`WriteJSArrayBuffer`/`WriteJSArrayBufferView`/`WriteJSMap`/`WriteJSSet`/`WriteJSPrimitiveWrapper`/`WriteJSRegExp`/`WriteJSDate` | `serialize.ts` |
| `SerializerDelegate::IsHostObject`/`WriteHostObject` (transfer mode, `process.env` as a plain object) | `serialize.ts` `writeHost`, `writeEnv` |
| instance-type switch; `Object::NoSideEffectsToString` | `kinds.ts` `kindOf`, `describe` |
| `ValueDeserializer::Read*`; `Message::Deserialize` (host objects first, the value, `kDeserialize`) | `deserialize.ts`, `install.ts` |
| blob `BaseObject` clone (a new handle over the same data queue) | `byte-store.ts` `blobHandles.clone` |

   Not ported: the wire format and its versions (nothing leaves the isolate: the tree is read once),
   `SharedArrayBuffer`/`WebAssembly.Module` transfer ids, V8's shared-object conveyor branches
   (JS shared structs/arrays, behind non-default flags), `MessagePort` and every other
   `BaseObject` (absent in the guest), and `FileHandle` fd hand-over (no consumer needs a moved fd
   inside one isolate; `AddNestedHostObjects` `kTransferList` expansion and custom `kTransfer`
   records run in Node's 5-phase order).
4. Proxy: runtime-js's `proxyIdentity` also keeps each guest Proxy's target (`targetOf`, `null`
   once revoked: `Array.isArray` throws only then) — V8's text of a Proxy is its target's.
5. `DOMException` (manager decision 4C, 2026-12-12): `web-shim.ts`'s `DOMException` ports Node
   v24.16.0's `internal/per_context/domexception` (`Object.getPrototypeOf(DOMException) === Function.prototype`,
   `Object.getPrototypeOf(DOMException.prototype) === Error.prototype`, return-override over
   `new Error()` keeping `[[ErrorData]]` and subclass prototypes, options-form `{ name, cause }`
   with Node's getter/coercion order and Symbol throws, internal WeakMap state behind enumerable
   `name`/`message`/`code` getters throwing Node's `[ERR_INVALID_THIS]` `TypeError`,
   `Symbol.toStringTag: 'DOMException'`, single 25-entry table with the 3 disused names returning
   code `0`, and private-slot `[kClone]`/`[kDeserialize]`). Resolves and deletes
   `distribution/isolate-guest-domexception-node-shape`, removes all 41 `DOMException` pins and
   the 514-row thrown-error mask from `structured-clone-matrix.test.ts`, and closes
   `abort-event-target.test.ts`'s `'default reason own keys'` and `node-file-pins.json`'s
   isolate `stack-domexception-message` pin.
6. Declared differences, each a pinned row class of `structured-clone-matrix.test.ts` (218 pinned
   rows across 3176 total, 0 masked, the same in `exec` and `runCode`; a declared row that equals
   Node is red; Classes 1A, 2A, late detached views, elements-kind history, inferred names,
   `process.env` object coercion, and existing-owner cross-references confirmed by manager decisions
   2026-12-12):

| class | rows | why | owner & removal criterion |
|---|---|---|---|
| a `SharedArrayBuffer`'s clone is the same object | 34 | V8 makes a second object over the same memory; pure JS cannot (nor probe growable-SAB view tracking without mutating the SAB). Visible ceilings pinned explicitly: identity (`clone === sab`), own props/prototype preserved on clone, growable-SAB views fixed at clone-time length after `.grow()`, and fixed-at-end GSAB view `className` where no room remains for another whole element (`off + byteLen + bpe > sabByteLength`) | this ADR (manager 1A); compat — removable if host exposes native SAB handle cloning |
| Promise / generator / iterator / `Intl` / `arguments` told by prototype or `[[Class]]` | 60 | no side-effect-free brand check in JS; spoofed/null-proto objects (`promise-like-object`, `promise-null-proto`, `iterator-like-object`, `map-iterator-null-proto`, `generator-null-proto`, `arguments-tagged`) differ | runtime-js `util-types.ts` (manager 2A) — removable if V8 exposes side-effect-free brands to JS |
| `WebAssembly.Module`, shared `WebAssembly.Memory`: loud `NotImplementedError` | 21 | Node clones; JS cannot share compiled code or memory into a second object (`wasmMemoryKind` uses captured native `.buffer` getter before policy wrap so non-shared `WebAssembly.Memory` never detaches its buffer) | this ADR; compat — removable if host binds native Wasm clone |
| `KeyObject`, `BlockList`, `SocketAddress`, `createHistogram`, `monitorEventLoopDelay` | 50 | the API is a guest gap; a row whose API appears turns red | their respective API gaps — removed as each API ships |
| `process`: the DataCloneError names another first function | 10 | rifty's `process` own-property order | `runtime-js/process-own-keys-node-order` — removed when own keys match Node |
| `process.env` object value coercion | 1 | rifty's plain `process.env` does not coerce object values to strings on assignment (`writeEnv` coerces primitive non-Symbol values without invoking object `toString()` at clone time) | `runtime-js/process-env-node-prototype` — removed when `process.env` coerces on set |
| an ES module namespace clones | 1 | no namespace brand | `runtime-js/esm-namespace-brand` — removed when namespace brand lands |
| a `FileHandle` in `transfer`: `isolate-host.structuredClone.transfer(FileHandle)` | 2 | no consumer of an fd moved inside one isolate; full transfer-list validation (`AddNestedHostObjects` `kTransferList` included) and value serialization run first, real `FileHandle.prototype[kTransfer]`/`[kTransferList]` handle in-use/pending-close/closed/`kRefs`/prototype-removal and custom `[kTransfer]` overrides as Node, and unmodified idle-open handles throw before detaching any `ArrayBuffer` when no earlier transfer hook or state runs first (no `FileHandle.prototype[kDeserialize]` without an fd) | this ADR; compat — removable if fd transfer inside one isolate is implemented |
| array elements-kind history (`HOLEY_ELEMENTS` / `DICTIONARY_ELEMENTS`) | 2 | V8 keeps internal `HOLEY_ELEMENTS` (filled hole) or `DICTIONARY_ELEMENTS` (redefined accessor → data) after descriptors become plain data properties; takes sparse path ignoring props added by an element getter, unobservable from JS (clean dense/sparse controls match Node) | this ADR; compat — removable only via native V8 `ValueSerializer` |
| previously unseen view detached after its buffer was serialized or listed in `transfer` | 34 | once a buffer detaches, V8 erases `TypedArray`/`DataView` `byteOffset`/`byteLength` slots (`0`/`0` or `TypeError`); guest throws narrow `NotImplementedError('isolate-host.structuredClone(detached view over prior buffer)')` before committing additional transfers (28 rows). For detached resizable-buffer `DataView`, slot loss is indistinguishable from Node's OOB `DataCloneError` on `3-2`, so the guest throws `DataCloneError` for detached RAB `DataView` (matching Node on the 3 `3-2` rows while the 6 `0-0`/`0-track` rows diverge and are pinned: Node returns a view or fails at deserialize). Seen-view identity, seen-RAB post-detach deserialize failure, ordinary detached-input `DataCloneError`, and non-detached OOB all match Node | this ADR; compat — removable only if V8 preserves detached view slots or host binds native `ValueSerializer` |
| inferred/anonymous/bound constructor name with replaced own `.name` | 1 | V8 reads `SharedFunctionInfo::Name`; syntactic names (incl. `\uXXXX`, `get`/`set`, methods) are parsed from `Function#toString` without mutating `RegExp.$1`, but an anonymous, inferred, or bound function/class whose own `.name` was replaced cannot be separated from an inferred `.name` without invoking getters | this ADR; compat — removable only if `SharedFunctionInfo::Name` is observable from JS |
| bundled builtin function source text in `DataCloneError` | 1 | guest JS builtins (`DOMException`, `worker_threads.markAsUncloneable`) print esbuild-bundled source headers | compat row `Builtin function names` — removable when guest builtins keep native source headers |
| custom `Error.prepareStackTrace` sees internal serializer frames | 1 | `DataCloneError` frames include guest serializer helpers between `DOMException` and `structuredClone` | `runtime-js/isolate-error-stack-runtime-frames` — removed when internal frames are hidden |

   Not a matrix gate (existing owner: compat row `JS call stack depth`,
   `backlog/distribution/isolate-host-guest-stack-depth-not-nodes`): V8's recursion limit differs
   because isolated-vm's worker thread has a larger stack than Node's main thread, and the exact
   cutoff is stack-frame- and JIT-warmup-sensitive. Characterization probes (2026-12-12, linux-x64,
   Node v24.16.0 vs built guest `exec`/`runCode`, fresh top-level calls): nested arrays `[x]`
   overflow with `RangeError: Maximum call stack size exceeded` at depth **3,292** in Node
   (`3,291` OK), while fresh guest calls succeed past **18,000** and throw `RangeError` before
   **25,000** (warmed calls reach ~38k); nested objects `{ a: x }` overflow at **1,646** in Node
   (`1,645` OK), while fresh guest calls succeed past **5,000** before overflowing deeper (or hitting
   the default 30 s `timeoutMs` under repeated binary search due to per-object brand checks —
   `distribution/isolate-guest-structured-clone-speed`). No hardcoded depth cutoff is added.

## Alternatives rejected

- isolated-vm `ExternalCopy` (V8's own serializer): its `DataCloneError` is a `TypeError`, no Node
  host objects, copies outside the isolate's memory limit, and the guest would hold the ivm module
  (`Isolate`/`NativeModule` reachable — amends ADR-0557 §6).
- npm polyfills: scores above; none follows V8's order, texts or host objects.
- A host bridge: outside the memory limit, a host function over guest input (ADR-0557 §6).

## Consequences

- WPT `html/webappapis/structured-clone` and `safe-passing-of-structured-data`: every subtest
  gives live Node's result but `structured-clone.any.js`'s 6 Blob read-backs (`Response`) and
  `MessagePort`, `no-coop-coep`'s 2 channel rows; `messagechannel.any.js` (`MessageChannel`) and
  `serialization-via-idb.any.js` (`indexedDB`, absent in Node too) not run.
- jsdom 31, html-to-docx 2 run as in Node; jose 6's claims builder runs, its signing stops at
  `crypto.subtle` (`distribution/isolate-guest-crypto-subtle`).
- Browser hosts: no reader of the transfer mode; bundles: `@riftydev/io` byte-identical,
  `@riftydev/runtime-js` +663 B minified (+261 gzip -9; the Proxy target map, held weakly, and the
  `FileHandle` mark): one `WeakMap` entry and `WeakRef` per Proxy, no other change.
- Re-pin of Node: rerun the generator, the matrix and the WPT files.

## Cost

2026-12-10, linux-x64 WSL2, 20 threads, under the machine lock; base `b62f9555e`.

| | base | this | Node |
|---|---|---|---|
| `guest.js` | 8 333 477 B (gzip -9 1 890 056) | 8 368 934 (1 898 550): +35 457 (+8 494) | |
| warm `runCode('1')` p50, 2 × 200 alternating | 40.44 / 40.84 ms | 41.15 / 41.17 | |
| clone 1 MiB / 16 MiB `ArrayBuffer`, median | | 0.23 / 7.11 ms | 0.45 / 7.81 |
| clone 1 MiB / 16 MiB object graph, median | | 3 628 / 54 281 ms | 14 / 247 |
| smallest `memoryLimitMb` cloning the 16 MiB graph (building it alone: 56) | | 320 | heap 110 MB |
| the same, 16 MiB bytes (alone: 32) | | 48 | |

A graph is ~250× Node: every non-array object meets 25 brand checks (`Map`, `Set`, `WeakMap`,
`ArrayBuffer`, `DisposableStack`, wasm, …) and JS has only throwing ones (8–11 µs a throw, 4–6.5 with `Error.stackTraceLimit` 0; 60 % of a Node CPU profile
of the probe's candidate A). The
record tree holds the whole value before the copy is built: hence the memory.
