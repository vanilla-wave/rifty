---
area: runtime-js
status: draft
title: "`buf.slice()` returns a copy, not a view: a write through the slice does not reach the parent"
created: 2026-12-06
why: Node's `buf.slice` is `subarray` (shares memory); code that slices then writes (or reads a slice after the parent changes) sees different bytes, silently
sources: [PR-zlib-isolate]
code: [packages/io/src/buffer.ts, packages/io/src/buffer-prototype.ts]
---

## Context

Found by the zlib-diff `aborts` group in the isolate guest (PR t3/zlib-isolate), 2026-12-06, Node v24.16.0:

| program | Node | rifty (isolate guest) |
|---|---|---|
| `const b = Buffer.from('abc'); const s = b.slice(0, 1); s[0] = 0x7a; b.toString()` | `zbc` | `abc` |

Cause by reading: `Buffer` subclasses `Uint8Array` and installs no own `slice`, so `Uint8Array.prototype.slice` (a copy, species
`Buffer`) answers. Compat `docs/public/compat/buffer.md` row `buf.slice`: ⚠️ (was ✅ "subarray", false). Every host (same class).

Reach: zlib's own path does not slice-then-write; the zlib-diff `aborts` row 2 (`packages/isolate-host/tests/zlib-diff.test.ts`) is pinned
to rifty's value with this item as owner.

Dedup 2026-12-06: no item on `slice` (titles, `code:`, ADR-0030, `buffer-from-arraybuffer-zero-copy-view`, traps).

## Challenge

challenge: 2026-12-06 — not run (factual capture; no direction adopted)
