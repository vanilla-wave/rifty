# Compatibility matrix — Buffer (`@riftydev/io`)

Hand-maintained until `pnpm compat:generate` learns to source `@riftydev/io` tests.

Status of the Node-compatible `Buffer` polyfill that lives in `@riftydev/io` and
is re-exported by `@riftydev/runtime-js/builtins/buffer`.

Legend: ✅ implemented and tested · ⚠️ partial / known caveat / exact-version ceiling · ❌ not
implemented (throws `NotImplementedError` or `TypeError`).

| Feature | Status | Notes |
|---|---|---|
| `Buffer.from(string, encoding?)` | ⚠️ | utf8 default; honors hex/base64/base64url/ascii/latin1/utf16le; unpooled — its own `ArrayBuffer` at offset 0 (Node: a pool slice when small; `backlog/runtime-js/buffer-alloc-unsafe-pool`) |
| `Buffer.from(Uint8Array | array)`, `Buffer.from(object)` | ⚠️ | Unpooled — its own `ArrayBuffer` at offset 0 (Node: a pool slice when small; `backlog/runtime-js/buffer-alloc-unsafe-pool`); otherwise Node's `Buffer.from` step for step: copies a view or array-like (`ToUint8` per element), a `{ type: 'Buffer', data }` record, a `valueOf()` string/object, a `Symbol.toPrimitive` string; anything else `ERR_INVALID_ARG_TYPE` with Node's message (a null-prototype value's `Received` differs: `backlog/runtime-js/inspect-null-prototype-prefix`). Parity `buffer/legacy-constructor` |
| `Buffer.from(ArrayBuffer | SharedArrayBuffer, byteOffset?, length?)` | ✅ | Aliases the supplied store (ADR-0350); omitted `length` tracks resizable/growable stores, explicit `length` is fixed; coercion/bounds, detach, WASM growth, and cross-realm stores are tested |
| `new Buffer(…)`, `Buffer(…)` (deprecated, DEP0005) | ⚠️ | Node's: a plain function, `new` or not — a number is `Buffer.alloc`, the rest `Buffer.from` (both read per call); `Buffer.prototype`, `instanceof`, statics, `Buffer[Symbol.species]` (`FastBuffer`), `class X extends Buffer` (its `new` gives a plain Buffer) as Node; own `Symbol.hasInstance` (not Node's) for duplicated bundle copies. DEP0005 is never emitted — no stderr line, no `'warning'` event, `--throw-deprecation` does not exit (Node: once per process for a caller outside `node_modules`; the manager's 2026-12-06 extension of ADR-0574 §Corrections; pinned `buffer-legacy.test.ts` `declared: no DEP0005 …`; `backlog/runtime-js/node-modules-caller-detection`). Parity `buffer/legacy-constructor*`, `packages/isolate-host/tests/buffer-legacy.test.ts`, browser `buffer-*` node-file rows |
| `Buffer.alloc(size, fill?, encoding?)` | ✅ | Tiles encoded fill bytes; honors `encoding` for string fill; `size` validated as Node (`ERR_INVALID_ARG_TYPE`, `ERR_OUT_OF_RANGE` with Node's message) |
| `Buffer.allocUnsafe(size)` | ⚠️ | Zero-filled, unpooled (`backlog/runtime-js/buffer-alloc-unsafe-pool`); `size` not validated (`allocUnsafe(undefined)` is empty, Node `ERR_INVALID_ARG_TYPE`): `backlog/runtime-js/buffer-alloc-events-once-arg-errors` |
| `Buffer.concat(list, totalLength?)` | ⚠️ | Unpooled — its own `ArrayBuffer` at offset 0 (Node: a pool slice when small; `backlog/runtime-js/buffer-alloc-unsafe-pool`) |
| `Buffer.byteLength(string, encoding?)` | ✅ | |
| `Buffer.isBuffer(v)` | ✅ | Symbol-tag based |
| `Buffer.compare(a, b)` (static) | ✅ | |
| `buf.toString(encoding?, start?, end?)` | ✅ | utf8/utf16le/ascii/latin1/hex/base64/base64url |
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
| `Buffer.copyBytesFrom(view, offset?, length?)` | ⚠️ | Explicit byte-window copy (elements) of a TypedArray; unpooled — its own `ArrayBuffer` at offset 0 (Node: a pool slice when small; `backlog/runtime-js/buffer-alloc-unsafe-pool`) |
| `buf.readFloat{BE,LE}` / `buf.writeFloat{BE,LE}` | ✅ | |
| `buf.readDouble{BE,LE}` / `buf.writeDouble{BE,LE}` | ✅ | |
| `buf.swap16/32/64` | ✅ | |
| `buf.subarray(start?, end?)` | ✅ | Node's own: a fixed-length `FastBuffer` view (also over a resizable store) |
| `buf.copyWithin(...)` | ✅ | Inherited from `Uint8Array`; operates on the Buffer in place |
| `Buffer.poolSize`, `Buffer.constants` | ⚠️ | `Buffer.poolSize` is `8192`, as Node; rifty has no pool (`backlog/runtime-js/buffer-alloc-unsafe-pool`): a small `fs.readFileSync` result too is its own `ArrayBuffer` at offset 0 (Node: a pool slice) — pdf-lib 1.17.1 `embedJpg` of a second small file embeds here and is refused by Node (isolate library probe 2026-12-07). Pending: `require('buffer').constants` is `undefined` — tar@8's `extractSync` throws a `TypeError` reading it (`backlog/runtime-js/buffer-pending-statics`) |
| `Buffer.transcode(buffer, fromEnc, toEnc)` | ❌ | Pending |
| `kStringMaxLength` / `kMaxLength` | ❌ | Pending |
| `node:buffer` `Blob` / `File` / `atob` / `btoa` | ✅ | Browser-native re-exports |
| `node:buffer` `SlowBuffer(size)` | ✅ | = `allocUnsafeSlow` (no pool) |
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
