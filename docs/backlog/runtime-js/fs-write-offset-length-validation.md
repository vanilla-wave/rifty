---
area: runtime-js
status: draft
title: "A view write's offset and length are not validated as Node does; a callback `fs.write` with a string, boolean or bigint offset writes"
created: 2026-12-06
why: "`fs.write(fd, buf, '1', cb)` writes 3 bytes (and `{ offset: '1' }` 2) where Node throws `ERR_INVALID_ARG_TYPE` at the call: silent; every other bad offset or length is a code-less `RangeError`/`TypeError` (sync) or an error-less callback, where Node throws `ERR_OUT_OF_RANGE`/`ERR_INVALID_ARG_TYPE` synchronously"
sources: [docs/backlog/runtime-js/reference/fs-write-offset-length-validation/probe.cjs, PR-520]
code: [packages/runtime-js/src/builtins/fs.ts, packages/runtime-js/src/builtins/fs-read-arguments.ts]
---

## Context

Found by review round 2 of PR #520 (unit «fd writes and cp as Node»), which settled the position and
the options form of a view write; pre-existing (the PR changed none of these rows; 218 differing rows
of the reviewer's matrix before it, 88 after). Probe `probe.cjs`, Node v24.16.0 Linux x64 against
rifty in-process at PR #520 round 2 (`writeSync(fd, view, offset)`, `{ offset }`, `writeSync(fd, view,
0, length)`, callback `write` with each):

| value | Node | rifty |
|---|---|---|
| offset `'1'`, `true`, `1n` (callback) | throws `ERR_INVALID_ARG_TYPE` `The "offset" argument must be of type number` | **writes** 3 bytes (`{ offset: '1' }`, `true`: 2) — silent |
| offset `-1`, `2**53` | `ERR_OUT_OF_RANGE` `>= 0 && <= 9007199254740991` | sync: code-less `RangeError` (`offset must be a non-negative integer`, `length must be …`); callback: called with no error and no count |
| offset `1.5`, `NaN`, `Infinity` | `ERR_OUT_OF_RANGE` `It must be an integer` | as above |
| offset `4` (past a 3-byte view) | `ERR_OUT_OF_RANGE` `<= 3` | as above |
| `{ offset: 1n }` | `TypeError: Cannot mix BigInt and other types` (sync and callback throw) | sync same; callback same |
| length `-1`, `1.5`, `NaN` | `ERR_OUT_OF_RANGE` (`>= 0`, `an integer`) | code-less `RangeError` |
| length `Infinity`, `2**53`, `4` | `ERR_OUT_OF_RANGE` `<= 3` | code-less `RangeError` |

Node: `validateInteger(offset, 'offset', 0)` then `validateOffsetLengthWrite` in `lib/fs.js` (callback
form: synchronously, before the request). Reads have their own item: `fs-read-argument-errors-not-node`;
positions and encodings: `fs-write-sync-far-positions-and-encodings`; data: `fs-write-data-argument-types`.

Dedup (2026-12-06): «offset», «length», «validate» in runtime-js titles and `code:`: the three items above.

## Challenge

challenge: 2026-12-06 — finding capture; no premise critic (README §Challenge)
