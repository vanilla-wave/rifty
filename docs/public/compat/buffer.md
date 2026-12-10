# Compatibility matrix — Buffer (`@riftydev/io`)

Hand-maintained until `pnpm compat:generate` learns to source `@riftydev/io` tests.

Status of the Node-compatible `Buffer` polyfill that lives in `@riftydev/io` and
is re-exported by `@riftydev/runtime-js/builtins/buffer`.

Legend: ✅ implemented and tested · ⚠️ partial / known caveat / exact-version ceiling · ❌ not
implemented (throws `NotImplementedError` or `TypeError`).

| Feature | Status | Notes |
|---|---|---|
| `Buffer.from(string, encoding?)` | ✅ | utf8 default; honors hex/base64/base64url/ascii/latin1/utf16le; a pool slice under `Buffer.poolSize >>> 1` bytes, as Node (offset, 8-byte alignment, shared `.buffer`; parity `buffer/pool-slices`), Node's `length × 4` estimate before the exact size |
| `Buffer.from(Uint8Array | array)`, `Buffer.from(object)` | ⚠️ | A pool slice under `Buffer.poolSize >>> 1` bytes, as Node (offset, 8-byte alignment, shared `.buffer`; parity `buffer/pool-slices`); otherwise Node's `Buffer.from` step for step: copies a view or array-like (`ToUint8` per element), a `{ type: 'Buffer', data }` record, a `valueOf()` string/object, a `Symbol.toPrimitive` string; anything else `ERR_INVALID_ARG_TYPE` with Node's message (a null-prototype value's `Received` differs: `backlog/runtime-js/inspect-null-prototype-prefix`). Parity `buffer/legacy-constructor` |
| `Buffer.from(ArrayBuffer | SharedArrayBuffer, byteOffset?, length?)` | ✅ | Aliases the supplied store (ADR-0350); omitted `length` tracks resizable/growable stores, explicit `length` is fixed; coercion/bounds, detach, WASM growth, and cross-realm stores are tested |
| `new Buffer(…)`, `Buffer(…)` (deprecated, DEP0005) | ⚠️ | Node's: a plain function, `new` or not — a number is `Buffer.alloc`, the rest `Buffer.from` (both read per call); `Buffer.prototype`, `instanceof`, statics, `Buffer[Symbol.species]` (`FastBuffer`), `class X extends Buffer` (its `new` gives a plain Buffer) as Node; own `Symbol.hasInstance` (not Node's) for duplicated bundle copies. DEP0005 is never emitted — no stderr line, no `'warning'` event, `--throw-deprecation` does not exit (Node: once per process for a caller outside `node_modules`; the manager's 2026-12-06 extension of ADR-0574 §Corrections; pinned `buffer-legacy.test.ts` `declared: no DEP0005 …`; `backlog/runtime-js/node-modules-caller-detection`). Parity `buffer/legacy-constructor*`, `packages/isolate-host/tests/buffer-legacy.test.ts`, browser `buffer-*` node-file rows |
| `Buffer.alloc(size, fill?, encoding?)` | ✅ | Tiles encoded fill bytes; honors `encoding` for string fill; `size` validated as Node (`ERR_INVALID_ARG_TYPE`, `ERR_OUT_OF_RANGE` with Node's message); a size the host cannot give: V8's `RangeError: Array buffer allocation failed` (no fill) or `ERR_MEMORY_ALLOCATION_FAILED` (a fill), as Node — also where the engine refuses the length itself (Chromium's V8 sandbox past 2^35 − 1: 'Invalid typed array length'). Parity `buffer/alloc-max-length` |
| `Buffer.allocUnsafe(size)` | ✅ | A pool slice under `Buffer.poolSize >>> 1` bytes, as Node (offset, 8-byte alignment, shared `.buffer`; parity `buffer/pool-slices`); zero-filled (Node: uninitialized, any content); `size` validated as Node (`ERR_INVALID_ARG_TYPE`, `ERR_OUT_OF_RANGE`); a size the host cannot give: `ERR_MEMORY_ALLOCATION_FAILED`, as Node (also `allocUnsafeSlow`, `concat`) |
| `Buffer.concat(list, totalLength?)` | ✅ | A pool slice under `Buffer.poolSize >>> 1` bytes, as Node (offset, 8-byte alignment, shared `.buffer`; parity `buffer/pool-slices`); `list`/`totalLength` checked as Node; a `totalLength` past the parts zero-filled |
| `Buffer.byteLength(string, encoding?)` | ✅ | |
| `Buffer.isBuffer(v)` | ✅ | Symbol-tag based |
| `Buffer.compare(a, b)` (static) | ✅ | |
| `buf.toString(encoding?, start?, end?)` | ⚠️ | utf8/utf16le/ascii/latin1/hex/base64/base64url; a result past `kStringMaxLength` throws the engine's `RangeError: Invalid string length` (Node: `ERR_STRING_TOO_LONG`, `Cannot create a string longer than 0x1fffffe8 characters`) — not reached by any consumer yet |
| `buf.slice(start?, end?)` | ✅ | `this.subarray(start, end)`, as Node: a view (writes reach both ways), Node's offset coercion; `Uint8Array.prototype.slice.call(buf)` copies. Parity `buffer/slice-view` |
| `buf.equals(other)` | ✅ | |
| `buf.write(s, offset?, length?, encoding?)` | ✅ | Honors `length` truncation (whole utf8 sequences / utf16 units, as Node) and `encoding`; flexible overloads |
| `buf.compare(other, ...)` (instance) | ✅ | |
| `buf.copy(target, targetStart?, sourceStart?, sourceEnd?)` | ✅ | |
| `buf.fill(value, offset?, end?, encoding?)` | ✅ | Tile-fills strings; honors encoding |
| `buf.indexOf(value, byteOffset?, encoding?)` | ⚠️ | Int byte / string / sub-Uint8Array. utf16le needles match at any byte (Node: aligned 2-byte units); `byteOffset` coercion differs (`null`, non-numbers): `backlog/runtime-js/buffer-indexof-node-search` |
| `buf.lastIndexOf(value, byteOffset?, encoding?)` | ⚠️ | As `indexOf` |
| `buf.includes(value, byteOffset?, encoding?)` | ⚠️ | As `indexOf` |
| `buf.readUInt8/16/32/Int8/16/32 {BE,LE}` | ✅ | Via `DataView` |
| Lowercase `readUint*`/`writeUint*`/`readBigUint64*` aliases, `buf.toLocaleString()` | ❌ | Node's lowercase forms (same functions as `readUInt*`…) read `undefined`; `toLocaleString` is `Uint8Array`'s (`"104,105"`, Node: `=== toString`) — `backlog/runtime-js/builtin-alias-members` |
| `buf.writeUInt8/16/32/Int8/16/32 {BE,LE}` | ✅ | Returns post-write offset (Node parity) |
| `buf.read{U}IntLE/BE(offset, byteLength)` | ✅ | Variable-width 1–6 byte (≤48-bit); signed forms sign-extend |
| `buf.write{U}IntLE/BE(value, offset, byteLength)` | ✅ | 1–6 byte; returns offset+byteLength |
| `buf.readBig{U}Int64{BE,LE}` | ✅ | |
| `buf.writeBig{U}Int64{BE,LE}` | ✅ | |
| `buf.toJSON()` | ✅ | `{ type: 'Buffer', data: [...] }` round-trip |
| `Buffer.copyBytesFrom(view, offset?, length?)` | ✅ | Explicit byte-window copy (elements) of a TypedArray; a pool slice under `Buffer.poolSize >>> 1` bytes, as Node (offset, 8-byte alignment, shared `.buffer`; parity `buffer/pool-slices`) |
| `buf.readFloat{BE,LE}` / `buf.writeFloat{BE,LE}` | ✅ | |
| `buf.readDouble{BE,LE}` / `buf.writeDouble{BE,LE}` | ✅ | |
| `buf.swap16/32/64` | ✅ | |
| `buf.subarray(start?, end?)` | ✅ | Node's own: a fixed-length `FastBuffer` view (also over a resizable store) |
| `buf.copyWithin(...)` | ✅ | Inherited from `Uint8Array`; operates on the Buffer in place |
| `Buffer.poolSize` | ⚠️ | `Buffer.poolSize` is `8192` and the pool is Node's: small `allocUnsafe`/`from`/`concat`/`copyBytesFrom`/`fs.readFileSync` results are slices of one slab of `Buffer.poolSize` bytes taken when it is made, the threshold `poolSize >>> 1` read per call, reassignment as Node; the slab is untransferable (`postMessage(b, [b.buffer])` → `DataCloneError`, `b.buffer.transfer()` → `TypeError`); rifty's own work spends it only where Node's JS does (parity `buffer/pool-slices`, `buffer/pool-spent-by-modules`, `fs/read-write-buffer-pool`, `packages/isolate-host/tests/buffer-pool.test.ts`, node-file rows `buffer-pool-*`, `worker-transfer-pooled-buffer`); one pool per process / isolate run, never shared — except a same-realm child (no SAB or kernel Worker URL: [modules.md](./modules.md) same-realm row), which runs in its parent's realm and draws on its pool; pdf-lib 1.17.1 `embedJpg` of a second small file is refused as in Node (library probe). Differs: an ES module entry starts the pool at 0 where Node's loader has spent each `.mjs` source's bytes (`backlog/runtime-js/buffer-pool-esm-entry-offset`); a pooled view enqueued into a closed byte stream throws the detach error before Node's state error (`backlog/runtime-js/transfer-guard-state-error-order`); a WebCodecs `transfer` list (`VideoFrame`, `AudioData`, `EncodedVideoChunk`, `EncodedAudioChunk`: browser-only globals Node lacks, `backlog/runtime-js/guest-browser-only-globals`) detaches the slab in the browser runtime, every pooled Buffer of the process with it. |
| `node:buffer` `transcode(source, fromEnc, toEnc)` | ✅ | Node v24.16.0's bytes for every pair of `ascii`/`latin1`(`binary`)/`ucs2`(`utf16le`)/`utf8`, any spelling: ICU's replacements (`?` into ascii/latin1, an unmappable default-ignorable code point dropped; U+FFFD per maximal subpart into utf8 and ucs2), the refusals `U_INVALID_CHAR_FOUND` (malformed utf8 → ucs2, a lone surrogate ucs2 → utf8, a ucs2 source of no whole unit) and `U_ILLEGAL_ARGUMENT_ERROR` (another encoding) as Node's `Error` (`code`, `errno`); a non-`Uint8Array` source `ERR_INVALID_ARG_TYPE`; an empty source `Buffer.alloc(0)` before any check; the result its own store. Checked against live Node on every code point and every 2-byte prefix; parity `buffer/transcode`. Bytes are walked directly: no string-length ceiling |
| `node:buffer` `kMaxLength`, `kStringMaxLength`, `constants` | ✅ | `kMaxLength` = `constants.MAX_LENGTH` = 2^53 − 1 (Node's) on every host; a smaller host (the isolate's `memoryLimitMb`, Chromium: ~1 GiB yes, 2 GiB no, its V8 sandbox refusing lengths past 2^35 − 1) answers the allocation with Node's allocation-failure error (rows above), as Node short of memory. `kStringMaxLength` = `constants.MAX_STRING_LENGTH` is the engine's longest string, read at load: 2^29 − 24 (Node's) on V8 — Node, the isolate, Chromium (measured, Chromium 148); SpiderMonkey's 2^30 − 2 under Firefox (measured, Firefox 150; its lane is not run). `constants` a plain object, its members read-only and not configurable, `kMaxLength` writable as Node: a value patched before `node:zlib` loads bounds zlib's output (isolate). Parity `buffer/module-export-list`, `packages/isolate-host/tests/buffer-exports.test.ts` (tar@8.1.3 `extractSync` of a gzip, jimp@2.3.0 PNG reads, CommonJS and ESM), node-file rows `buffer-*` |
| `node:buffer` export list | ✅ | Node v24.16.0's keys in Node's order, each `typeof` and descriptor as Node's (`require`), and the same names as an ES module (their namespace order: [modules.md](./modules.md) `node:` built-ins). Parity `buffer/module-export-list`, `buffer/module-export-list-esm` |
| `node:buffer` `Blob` / `File` / `atob` / `btoa` | ✅ | Browser-native re-exports |
| `node:buffer` `SlowBuffer(size)` | ⚠️ | = `allocUnsafeSlow` (no pool); never warns — Node emits DEP0030 once per process (`backlog/runtime-js/slowbuffer-dep0030`) |
| `node:buffer` `isUtf8` / `isAscii` | ✅ | Byte-scan / fatal-decode predicates |
| `node:buffer` `INSPECT_MAX_BYTES` | ✅ | Live getter/setter; drives `util.inspect(buf)` `<Buffer …>` truncation (default 50) |
| `node:buffer` `resolveObjectURL(id)` | ❌ | `NotImplementedError` — no introspectable cross-realm blob registry |
| `node:string_decoder` `StringDecoder` | ✅ | Every encoding and spelling above; chunk-boundary carry (split utf8, surrogate pair, base64 remainder, odd utf16le byte), `end`/`text`, `lastChar`/`lastNeed`/`lastTotal`, argument errors as Node (port of `src/string_decoder.cc`) |

## Encoding support

| Encoding | encode | decode |
|---|---|---|
| `utf8` / `utf-8` | ✅ | ✅ |
| `utf16le` / `utf-16le` / `ucs2` / `ucs-2` | ✅ | ✅ |
| `ascii` | ✅ | ✅ |
| `latin1` / `binary` | ✅ | ✅ |
| `hex` | ✅ | ✅ |
| `base64` | ✅ | ✅ |
| `base64url` | ✅ | ✅ |

Names follow Node's `normalizeEncoding` (any case: `'UTF8'`, `'Latin1'`, `'UCS-2'`); unknown → `ERR_UNKNOWN_ENCODING`.
Decoding input outside the alphabet follows Node's native decoders: base64 takes both alphabets, skips
other characters, stops at `'='`; hex stops at the first bad pair.

## Tests

- Unit tests live in `packages/io/src/buffer.test.ts`.
- Parity tests:
  - `tools/node-parity-runner/cases/buffer/write-encodings.case.ts`
  - `tools/node-parity-runner/cases/buffer/alloc-fill-encoding.case.ts`
  - `tools/node-parity-runner/cases/buffer/from-and-encodings.case.ts`
  - `tools/node-parity-runner/cases/buffer/encoding-names.case.ts`
  - `tools/node-parity-runner/cases/buffer/decode-invalid-input.case.ts`
  - `tools/node-parity-runner/cases/buffer/readwrite.case.ts`
  - `tools/node-parity-runner/cases/string_decoder/encodings-split.case.ts`
  - `tools/node-parity-runner/cases/buffer/concat-equals.case.ts`
  - `tools/node-parity-runner/cases/buffer/extends-uint8array.case.ts`
  - `tools/node-parity-runner/cases/buffer/from-backing-store-alias.case.ts`

## Known limitations

- `Buffer.allocUnsafe` zero-initialises (we go through `new Buffer(size)` →
  `new Uint8Array(size)`); Node leaves memory uninitialised for speed. No
  semantic difference for code that reads back what it wrote.
