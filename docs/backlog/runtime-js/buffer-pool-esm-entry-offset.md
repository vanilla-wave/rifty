---
area: runtime-js
status: draft
title: rifty's ESM loader does not spend the Buffer pool on module sources as Node's does
created: 2026-12-09
why: Node's ESM loader reads each ES module source of the graph as a Buffer (pooled under 4 KiB), so the first small Buffer in an `.mjs` program sits after them; rifty's starts at 0, and every offset in that program's first slab is shifted against Node's — code reading a pooled Buffer's `.buffer` without its `byteOffset` (pdf-lib `embedJpg`) can then differ on ESM while it matches on CommonJS.
sources: [branch t3/buffer-pool-as-node (Buffer pool as Node, 2026-12-09)]
code: [packages/io/src/buffer.ts, packages/runtime-js/src/module-loader]
---

## Context

Node v24.16.0, linux-x64, 2026-12-09, stdout a pipe (`node f | cat`; stdout to a file spends the pool
itself); each program prints its first `Buffer.allocUnsafe(1).byteOffset`:

| entry | Node |
|---|---|
| `a.mjs` (63 B): `process.stdout.write(Buffer.allocUnsafe(1).byteOffset + '\n');` | 64 |
| `b.mjs` (81 B) `import './d.mjs'` + the same line; `d.mjs` 103 B of comment | 192 = 88 + 104 |
| any `.cjs` / `-e` (sources read as utf8 strings) | 0 |

The spend is each loaded `.mjs` source's byte length, rounded up to 8 (the pool's alignment) — inferred
(not read from Node's source) as a pooled `Buffer` read of the source: a 4087 B source gives 4088, a 4167 B one 0 (over `poolSize >>> 1`); `package.json` and the path do not count (fresh review of
this draft: 50 B → 56, 150 → 152, 350 → 352; `type` in `package.json` no effect).

rifty, isolate host (`createSandbox()`, `writeFile('a.mjs', …)`, `exec('a.mjs')`, built
`packages/isolate-host/dist`): 0 for the same `a.mjs`. Browser hosts not measured. The parity runner
cannot show it: its pool cases run CommonJS in one realm and fill the current slab in their own first
lines.

## Question

Does rifty's ESM loader read module sources in a way that can spend the guest realm's pool exactly as
Node does (each source under `Buffer.poolSize >>> 1` bytes a pooled Buffer, in Node's load order,
including `import()` and `require(esm)`), or is it a declared ceiling (compat `buffer.md`
`Buffer.poolSize` row) with these measurements?
