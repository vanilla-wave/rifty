---
area: runtime-js
status: draft
title: fs.promises.open() and FileHandle API
created: 2026-06-12
why: callback/sync fd APIs plus promises mkdtemp/opendir/truncate are covered, but the richer FileHandle object surface is larger than the high-frequency fd wall and should not be faked
user_story: As a developer using `await fs.promises.open(path)` and the returned `FileHandle` (`fh.readFile`/`fh.write`/`fh.close`), I want it to work in rifty, but `fs.promises.open()` is deliberately unexposed (no FileHandle object, lifetime, or use-after-close semantics yet).
sources: [docs/research/open-webcontainers-alternative-2026-06.md]
code: [packages/runtime-js/src/builtins/fs.ts]
---

## Context

The runtime fd slice exposes `open`/`read`/`write`/`close`/`fstat`/`ftruncate`
callback and sync forms, plus `promises.mkdtemp`, `promises.opendir`, and
`promises.truncate`. It deliberately does not expose `fs.promises.open()`, since
that returns a long-lived `FileHandle` object with async methods, lifetime rules,
and Node-specific disposal behavior.

2026-12-09, consumer (document-generator probe, isolate guest, Node v24.16.0): image-size 2.3.0
`imageSizeFromFile(path)` (`image-size/fromFile`, 40.3 M weekly package) stops at
`fs.promises.open` (`dist/cjs/fromFile.js:52`, `dist/esm/fromFile.js:22`) with `TypeError:
fs.promises.open is not a function` — from the ES module build `TypeError: __m0(...).promises.open
is not a function`, the ESM rewriter's namespace access showing in the message — the export reads
`undefined`, not a loud `NotImplementedError` (repro: `console.log(typeof
require('fs').promises.open)` — Node `function`, guest `undefined`). The `imageSize(buffer)` calls
before it did not throw (their values are not compared: the program prints at its end).

## Options or Next

- Add `fs.promises.open()` only when a package actually needs `FileHandle`.
- Reuse the runtime-local fd table internally, but document path-backed semantics
  unless the lower VFS fd API lands first.
- Include `readFile`/`writeFile`/`read`/`write`/`stat`/`truncate`/`close` methods
  and rejected-use-after-close behavior in the first tested slice.

## Reversibility

REVERSIBLE local runtime-js API addition, but should be parity-tested before it
is exposed because ecosystem code tends to rely on `FileHandle` lifetime details.
