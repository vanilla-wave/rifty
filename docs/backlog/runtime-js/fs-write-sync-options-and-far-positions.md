---
area: runtime-js
status: draft
title: "`fs.writeSync(fd, view, options)` is refused, and a write far past the end gives a code-less RangeError"
created: 2026-12-01
why: "A program using Node's options form of `writeSync` fails, and one that writes at a huge position gets `RangeError: Array buffer allocation failed` with no code where Node writes a sparse file or throws `EFBIG`"
sources: [docs/backlog/runtime-js/reference/fs-write-sync-options-and-far-positions/probe.cjs]
code: [packages/runtime-js/src/builtins/fs.ts]
---

## Context

Found 2026-12-01 in the unit «fd writes and cp as Node», which settled only what a position value
means. Probe `probe.cjs`, Node v24.16.0 Linux x64 against rifty in-process (main 004c01d4a has the
same code on both paths):

| call | Node | rifty |
|---|---|---|
| `writeSync(fd, view, { position: 1 })`, `{}`, `{ offset, length, position }` | 2, 2, 1 bytes written | `RangeError: offset must be a non-negative integer`, no code |
| `writeSync(fd, 'XY', 2 ** 53 - 1)` | `EFBIG: file too large, write` | `RangeError: Invalid typed array length: 9007199254740992`, no code |
| `writeSync(fd, 'XY', 2 ** 40)` | 2 (a sparse file) | `RangeError: Array buffer allocation failed`, no code |

The callback `fs.write(fd, view, options, cb)` takes the options. Offset/length checks of the write
entries: `fs-read-argument-errors-not-node` (reads) and `fs-write-data-argument-types` (data).

Dedup (2026-12-01): `writeSync` in titles and `code:`: the two items above, `fs-fd-write-by-range` (cost).

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
