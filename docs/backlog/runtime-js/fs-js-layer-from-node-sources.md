---
area: runtime-js
status: draft
title: Should the JS layer of node:fs be Node's own lib/fs.js over rifty bindings, as a goal of its own
created: 2026-11-29
why: "`fs` is hand-written and keeps yielding parity drafts one corner at a time (missing exports reading `undefined`, argument and option corners); the Node-sources conveyor is the project's chosen route for `events` and the stream core"
sources: [docs/backlog/runtime-js/reference/fs-js-layer-from-node-sources/pr728-review-probe.cjs, docs/backlog/epics/node-streams-as-in-node/goal.md, docs/backlog/runtime-js/fs-async-option-corners.md, docs/backlog/runtime-js/fs-write-data-argument-types.md, docs/backlog/runtime-js/fs-path-invalid-arg-type.md, docs/backlog/runtime-js/fs-read-argument-errors-not-node.md, docs/adr/runtime-js/0575-stream-core-and-fs-streams-are-node-v24-16-0-s-own-sources.md]
code: [packages/runtime-js/src/builtins/fs.ts]
---

## Question

Does `node:fs`'s JS layer (`lib/fs.js`, `lib/internal/fs/promises.js`, `lib/internal/fs/utils.js`) become
Node v24.16.0's own source over a rifty-owned `internalBinding('fs')` on every host — a goal of its
own — or does the hand-written module stay and its drafts close one by one?

Context, the manager's, nothing measured: the `fs-*` drafts in `sources` are examples of the tail a
hand-written `fs` produces (not the whole list). Node's files would bring the export list, argument validation, option handling and
`signal` checks as Node has them; rifty would own a binding the size of Node's C++ `fs` binding over
the VFS on four hosts (sync and async forms, `FSReqCallback`, `Stats` arrays, `FileHandle`). Size,
the per-call cost in the isolate, and how much of today's host-specific `fs` (RPC, fd tables, I/O
turn of PR #468) survives under such a binding are not measured.

Answered for now, 2026-11-29 — the user (manager thread 846de647), «ок, продолжай» to the manager's
list introduced with «Открыты три небольших вопроса; «ок» означает мою рекомендацию по всем трём.»;
the third: «JS-слой `fs` целиком из исходников Node отдельной целью. Это закрыло бы разом около
двадцати функций `fs`, которые сейчас молча `undefined`, и углы проверки аргументов. Цена — свои
привязки под `lib/fs.js` на четырёх хостах; размер я не мерил. Рекомендую отложить до ядра потоков
и zlib, офисным библиотекам это не мешает. Слабое место: тихие `undefined` — нарушение наших же
правил, их, возможно, стоит закрыть раньше отдельным небольшим PR.» So: deferred.

The manager's reading, not the user's words: «до ядра потоков и zlib» = until the stream core is
wired (units 8a–8c of goal `node-streams-as-in-node`) and `node:zlib` has landed (goal
`node-zlib-on-every-host`); the question then returns to the user, with measurements; the silent
`undefined` exports were not deferred by this answer (delivered with `FileHandle`, branch `t3/fs-fd-filehandle`, 2026-12-09:
every name real or a named refusal, parity `fs/module-export-list`). Input measured there: Node's
`lib/internal/fs/promises.js` is 1357 lines, its `FileHandle` + `fsCall` ≈ 330 over 48 binding calls;
the hand-written `FileHandle` over rifty's fd table ≈ 400–500.

Open flags (unit 9-i, 2026-12-01, both fs streams × 28 flags × 3 targets, isolate vs Node; `fs-streams.test.ts`): `'zz'`, `''`, `1.5`, `{}` are
`EINVAL` at the open where Node's `stringToFlags`/`parseFileMode` layer gives `ERR_INVALID_ARG_VALUE`/`ERR_OUT_OF_RANGE`; `-1` is `EINVAL`
where Linux decides by the target; `O_CREAT` (64) on a directory opens where Linux is `EISDIR`. Loud on both sides.

More of the tail (PR #728 review rounds 1–4, 2026-12-09; probe `reference/…/pr728-review-probe.cjs`, Node v24.16.0
Linux, stdout a pipe, vs rifty in-process at the PR head; on main, or a corner of a member the PR made real; the
manager's call: recorded here, not fixed in the PR).
Already elsewhere: `cpSync` of a directory without `recursive` (`ERR_FS_EISDIR` vs `EISDIR … copyfile`,
`fs-async-option-corners`); `readSync`'s fd checked before its bounds (`fs-read-argument-errors-not-node` 7); open
flags (paragraph above).

| call | Node | rifty |
|---|---|---|
| `writeFileSync(-1, 'x')`, `appendFileSync(-1, 'x')` | `EBADF` `write` | `ERR_OUT_OF_RANGE` (fd) |
| `writeFile(-1, 'x', cb)`, `appendFile(-1, …)` | throws `ERR_OUT_OF_RANGE` at the call | `cb(ERR_OUT_OF_RANGE)` |
| `writeSync(999, buf, -1)` | `ERR_OUT_OF_RANGE` (offset) | `EBADF` (fd looked up first) |
| `futimesSync(999, {}, 1)` | `ERR_INVALID_ARG_TYPE` (atime) | `EBADF` |
| `fstatSync(-1.5)` | `ERR_OUT_OF_RANGE` `>= 0 && <= 2147483647` | same code, `It must be an integer` |
| `fstatSync(1n)` | `… Received type bigint (1)` | `… (1n)` |
| `fchmodSync(-1, 0o644)` | `ERR_OUT_OF_RANGE` (fd) | `NotImplementedError('fs.fchmodSync')` before the fd |
| `readvSync(fd, [b], 1.5)` | reads 2 (a non-integer position is the fd's offset) | `ERR_OUT_OF_RANGE` (position) |
| `readvSync(fd, [])` | `EINVAL` `read` | 0 |
| `readv`/`writev(999, [b], cb)` | `cb(EBADF, number, array)` | `cb(EBADF)` |
| `FileHandle.write('ab', 0, 'bogus')` | writes 2 | rejects `ERR_UNKNOWN_ENCODING` |
| `promises.open('f', 'bogus')` | `ERR_INVALID_ARG_VALUE` (flags) | `EINVAL` `open` |
| `promises.open('f', 'r', 'abc')` | `ERR_INVALID_ARG_VALUE` (mode) | opens |
| `mkdtempDisposableSync(p)`'s prototype | `Object.prototype` | `null` |
| `port.postMessage(fh, [fh])` | transfers (`fh.fd` -1 after) | `DataCloneError` (not declared) |
| `fstatSync(1)`, `futimesSync(1, 1, 1)` (stdout a pipe) | a `Stats`; ok | `EBADF` |
| `ftruncateSync(1)` (a pipe) | `EINVAL` | `EBADF` |
| `readSync(fd, new Float64Array(1), 0, 8, 0)` (any view but a `Uint8Array`) | reads 8 | `TypeError('buffer must be a Uint8Array')`, no named refusal |
| `fh.writev([d])`, `fh.readv([d])`, `fs.writev(fd, [d], cb)`, `d` a view of a detached buffer | 0 | `TypeError: Cannot perform Construct on a detached ArrayBuffer` (`viewsOf`; `fs.writev` at the call) |
| `readFile(fd, cb)` of an 8-byte file, the result (after PR #736's pool; `fs/fd-arguments-mutated-after-call` leaves it out) | its own store (`ReadFileContext`: `allocUnsafeSlow(size)`), no pool | a pool slice (`readFileSync` underneath) |
| `readFile(fd, cb)` / `readFileSync(fd)` from an offset: a 5000-byte file at 4999, and at its end | a view of what is left over a store of the file's size (5000: no pool; 8 bytes: callback its own, sync the pool's `allocUnsafe(size)`) | a pool slice of what is left (8 spent); at the end an empty own store |
| `fh.readFile()` of a file over 2 GiB − 1 (any encoding) | `ERR_FS_FILE_TOO_LARGE` before allocating | allocates the size (`RangeError` or memory) |
| `fh.readFile(enc)` over several reads | decodes each read (`StringDecoder.write`, then `end`: a patched prototype sees the calls) | joins the reads, decodes once (same text) |

Code reads, not probed: a `FileHandle` collected open whose close fails stays silent (Node: its destructor's
close error is an uncaught exception); a handle's streams take `fs.ReadStream`/`WriteStream` off the realm's `fs`
(a program replacing them changes them; Node: its own classes); the export-list check (`fs/module-export-list`)
compares names and value types, not arities or `constants` keys.

Owner: the manager, after those two.

## Challenge

challenge: 2026-11-29 — the user's deferral recorded; premise critic when the question is taken up (README §Challenge)
