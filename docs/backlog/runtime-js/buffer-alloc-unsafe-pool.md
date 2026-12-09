---
area: runtime-js
status: draft
title: Small Buffers share Node's 8 KiB pool slab — allocUnsafe, Buffer.from(string | view | array-like), concat, copyBytesFrom, fs.readFileSync
created: 2026-11-26
why: Node hands small allocUnsafe/from(string)/from(view or array-like)/concat/copyBytesFrom Buffers, and fs.readFileSync results, as views into one 8 KiB pool ArrayBuffer (byteOffset > 0, shared `.buffer`); in the isolate rifty allocates each one alone, so code reading `.buffer`/`byteOffset` sees other values
sources: [PR-469-external-review, docs/backlog/distribution/reference/isolate-library-probe/README.md]
code: [packages/io/src/buffer.ts, packages/runtime-js/src/builtins/fs.ts]
---

## Context

Found by the PR #469 external review (buffer ownership in `fs`). Measured 2026-11-26, Node v24.16.0
macOS arm64 vs rifty isolate (`runCode`, PR #469 head), program
`const a = Buffer.allocUnsafe(8), b = Buffer.allocUnsafe(8); console.log(a.buffer.byteLength, a.byteOffset, b.byteOffset, a.buffer === b.buffer, Buffer.from('ab').buffer.byteLength, Buffer.poolSize)`:
Node `8192 0 8 true 8192 8192`, rifty `8 0 0 false 2 undefined`. `io/buffer.ts` says it does not pool
(`allocUnsafeSlow` ≡ `allocUnsafe`); in-process the guest's `Buffer` draws from the pool it shares with the host process (PR #469
review; not re-run here). Not `buffer-pending-statics` (that is the `poolSize`
static only, no allocation behavior).

Trap for the implementer: a string write hands the store `Buffer.from(string)` without a copy
(`fs.ts` `writeFileImpl`, PR #469: "an encoded string is already ours"). If `from(string)` starts
drawing from a pool, the store keeps a slice of the pool slab, reachable by the guest through
`.buffer` of any later pooled Buffer — the aliasing PR #469 fixed, back. Copy pooled string bytes
there, and add a parity row (`fs.writeFileSync(p, 'abc'); Buffer.allocUnsafe(8).buffer` filled →
file intact). Owner: io Buffer. Trigger: a package reading `.buffer`/`byteOffset` of a small Buffer, or a
perf need for small allocations. Compat: `buffer.md` rows `Buffer.allocUnsafe(size)` and
`Buffer.poolSize`.

First measured consumer (isolate library probe, 2026-12-07, `5dbf7d077`, sandbox `exec` vs Node
v24.16.0 linux-x64, `gen/pdf-jpg-pooled.cjs`): `fs.readFileSync` of two files under 4 KiB in a row
(168 and 178 bytes) — Node `byteOffset` `0` then `168`, `.buffer.byteLength` `8192`; rifty `0`,
`0`, `178`. pdf-lib 1.17.1 `embedJpg` reads `new DataView(bytes.buffer)` from offset 0
(`JpegEmbedder.js:41-43`): Node refuses the second file (`SOI not found in JPEG`, the PDF written
without the image), rifty embeds it — exit 0 both, a different PDF. Silent; a pdf-lib bug Node
exposes and rifty hides, reached by a small file read after another small read (measured with
168 and 178 bytes; the 4 KiB bound is Node's `poolSize >>> 1`, from Node's source, not measured).
The path is not `allocUnsafe`/`from(string)`: rifty's `readFileSync` returns `ownedBuffer(bytes)` =
`Buffer.from(Uint8Array)` (`fs.ts` `decodeResult`), Node's draws from the pool (`tryCreateBuffer`).
Same run (cross-review of PR #617, 2026-12-07): `Buffer.from(new Uint8Array(n))` and
`Buffer.from([…])` small — Node pool slices, rifty not; so a pool for `allocUnsafe`/`from(string)`
alone leaves S1 as is. Round 2 of that review, Node v24.16.0: `concat`, `copyBytesFrom` small are
pool slices too, rifty's are not; `alloc`, callback `readFile` and `fs.promises.readFile` are
unpooled in Node as well. Acceptance includes `gen/pdf-jpg-pooled.cjs` equal to Node.

Kernel `worker_threads` `transferList` moves for real since 2026-12-08 (PR #673), so a second
consumer: `w.postMessage(b, [b.buffer])` with `b = Buffer.from('ab')` — Node v24.16.0 refuses
(`DataCloneError` `Cannot transfer object of unsupported type.`: Node marks the pool slab
untransferable); rifty, by reading (unrun), detaches `b`'s own unpooled buffer and sends it. A pool must keep
Node's untransferable mark (`markAsUntransferable` on the slab).

## Challenge

challenge: 2026-11-26 — finding capture; no premise critic (README §Challenge)
