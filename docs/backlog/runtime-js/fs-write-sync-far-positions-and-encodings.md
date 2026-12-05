---
area: runtime-js
status: draft
title: "An fd write far past the end, or with an unknown encoding name, throws where Node writes or gives EFBIG"
created: 2026-12-01
why: "A write at a huge position gets `RangeError: Array buffer allocation failed` with no code where Node writes a sparse file or throws `EFBIG`; an unknown encoding name is `ERR_UNKNOWN_ENCODING` where Node writes the string"
sources: [docs/backlog/runtime-js/reference/fs-write-sync-far-positions-and-encodings/probe.cjs]
code: [packages/runtime-js/src/builtins/fs.ts]
---

## Context

Found 2026-12-01 in the unit «fd writes and cp as Node» (PR #520), which settled what a position value
means and the view write's options form (`null` offset included: parity `fs/fd-write-offset-forms`).
Probe `probe.cjs`, Node v24.16.0 Linux x64 against rifty in-process (also on main 004c01d4a):

| call | Node | rifty |
|---|---|---|
| `writeSync(fd, 'XY', 2 ** 53 - 1)` | `EFBIG: file too large, write` | `RangeError: Invalid typed array length: 9007199254740992`, no code |
| `writeSync(fd, 'XY', 2 ** 40)` | 2 (a sparse file) | `RangeError: Array buffer allocation failed`, no code |
| `writeSync(fd, 'abcd', null, 'bogus')`, `…, '')`, callback `write` with `'bogus'` (review round 1 of PR #520) | 4 | `ERR_UNKNOWN_ENCODING` |
| `writeSync(fd, '', null, 'bogus')` | 0 | `ERR_UNKNOWN_ENCODING` |

All loud, none silent. Data checks of the write entries: `fs-write-data-argument-types`; reads:
`fs-read-argument-errors-not-node`.

Dedup (2026-12-01): `writeSync` in titles and `code:`: the two items above, `fs-fd-write-by-range` (cost).

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
