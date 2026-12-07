---
area: runtime-js
status: draft
title: A multi-round async fs operation reads the caller's buffer, and its abort signal, as late as Node's rounds do
created: 2026-11-26
why: Node's writeFile is open + write + close, each a threadpool round, so a buffer mutation in a setImmediate after the call can still land in the file (a race in Node by calling context, Correction in Context), and an abort in a setImmediate (or a sibling fs completion) after the call still reaches it; a single I/O turn per operation (fs-callbacks-io-turn) does not reach either
sources: [docs/backlog/runtime-js/reference/fs-async-op-io-rounds/moment.cjs, docs/backlog/runtime-js/reference/fs-async-op-io-rounds/context.cjs, docs/backlog/runtime-js/reference/fs-async-op-io-rounds/context-runs-2026-11-29.txt, packages/runtime-js/src/builtins/fs-io-turn.ts, tools/node-parity-runner/cases/fs/async-write-buffer-moment.case.ts, tools/node-parity-runner/cases/fs/file-signal-too-late-program.ts, docs/backlog/runtime-js/reference/fs-signal-abort-after-call-probe.cjs, PR-472]
code: [packages/runtime-js/src/builtins/fs.ts, packages/runtime-js/src/builtins/fs-streams.ts, packages/runtime-js/src/builtins/fs-signal.ts]
---

## Context

Found 2026-11-26 by the buffer-ownership fix (branch `fix/fs-store-aliases-caller-buffer`): rifty's
async write entries now take the caller's bytes at the call on every host (the memory store no
longer keeps the caller's buffer). Unit 4 (`fs-callbacks-io-turn`) moves each callback/promise
operation into one I/O turn (`ioTurn(op)`), which covers a mutation in the caller's tick, a
microtask or a `nextTick`. Not covered: operations Node runs over several rounds.

Probe `reference/fs-async-op-io-rounds/moment.cjs` (fresh dir per run; `b = new Uint8Array([1,2,3])`,
call, then `b.fill(9)` at the moment; file bytes after completion). Node v24.16.0, macOS arm64:

| entry | Node, `setImmediate` mutation | rifty (all hosts, after the fix) |
|---|---|---|
| `fs.promises.writeFile`, `fs.promises.appendFile`, `fs.writeFile(cb)` | 9,9,9 (60/60 on macOS arm64, called from an immediate); a race in Node by calling context — Correction below | 1,2,3 |
| `fs.appendFile(cb)`, `FileHandle.writeFile`, `FileHandle.write` | 9,9,9 (60/60 on macOS arm64: callback `appendFile` called from an immediate — a race in Node by calling context, Correction below; the `FileHandle.*` entries called after `await fs.promises.open`, an fs completion; `FileHandle.writeFile` with a `nextTick` mutation 1,2,3 in 2/30) | missing |
| `fs.write(fd, cb)` (one round) | races: 1,2,3 in 28/30 on one run, 9,9,9 in 30/30 on a later one | 1,2,3 |
| open `fs.WriteStream` `write()` | 9,9,9 (60/60) | 1,2,3 |

rifty measured in-process (`inproc.mts` of `docs/backlog/epics/node-streams-as-in-node/reference/`),
isolate (`runCode`), COI Workbench and no-COI SDK (`tests/*/node-file-parity.spec.ts` with the probe
as a temporary program): the same rows on all four. Unit 4's author measured (Node, 20 runs; host
and calling context not recorded): `writeFile` 9,9,9 at a mutation right after / in a microtask / in
`setImmediate`; `write(fd)` 9,9,9 / 9,9,9 / 1,2,3. Which mutations land past the first round races
in Node, the `setImmediate` row of the whole-file entries included (Correction below).
Owner: runtime-js fs. Trigger: unit 4 landing (then
re-measure on its turn), or a program refilling a pooled buffer before its write settles. Compat:
`fs.md` ⚠️ row on async writes.

Correction 2026-11-29 (review of PR #503): the `setImmediate` row of the whole-file entries is a
race in Node. `moment.cjs` calls after `await new Promise(r => setImmediate(r))` (from an
immediate); its «60/60» is a macOS arm64 count. Probe `reference/fs-async-op-io-rounds/context.cjs`,
Node v24.16.0, WSL2 Linux x64, ext4, 25 runs per cell, `1,2,3` : `9,9,9`, two runs of the table
(raw: `reference/fs-async-op-io-rounds/context-runs-2026-11-29.txt`):

| call made from | `fs.writeFile(cb)` | `fs.promises.writeFile` | `fs.appendFile(cb)` |
|---|---|---|---|
| main module | 20:5, 10:15 | 20:5, 5:20 | 20:5, 10:15 |
| a timer | 10:15, 8:17 | 18:7, 6:19 | 12:13, 10:15 |
| an immediate | 5:20, 6:19 | 2:23, 1:24 | 7:18, 5:20 |
| an `fs.stat` callback | 0:25, 0:25 | 0:25, 0:25 | 0:25, 0:25 |

What this carries, and no more (the one place this item states the result; every other passage
points here):

- Main module, a timer, an immediate: both results occur and the share moves between runs (main
  module 20:5 and 10:15; the reviewers' own cells: 21:4, 12:8, 11:9, 17:3).
- An `fs.stat` callback: `9,9,9` in every measured run (150 here, 75 by the reviewer). Other fs
  callbacks were not measured.
- Other contexts, the reviewers' numbers, their programs not kept here: a socket `data` callback
  gave `9,9,9` in 800 of 800; the same with another fs completion in the same poll batch and a
  short synchronous block gave `1,2,3` in 19–20 of 20. So neither «always from a poll-phase
  callback» nor «only from an fs callback» is carried.
- rifty's side: `1,2,3` measured on four hosts from `moment.cjs`'s context (above); from the other
  contexts it is read from the code (the operation turn reads the view before the caller's
  immediate), not run. So where rifty's bytes are one of Node's results and where they differ from
  every Node run follows from the rows above only as far as that reading holds.
- Mechanism (read from Node's source, not measured): the open completes on the threadpool, the
  write is submitted from the loop thread afterwards and reads the caller's memory on a pool
  thread, before or after the immediate.
- `context.cjs` was not run on macOS or Linux CI.

### `signal` (PR #494; unit 7's Acceptance 5a: `reference/fs-async-op-io-rounds/unit-7-fs-signal.md`)

The same root for `readFile`/`writeFile`/`appendFile` `signal`, under the rule that rifty never
reports a result that contradicts what it did to the file or the fd (`reference/fs-async-op-io-rounds/unit-7-fs-signal.md`, Decisions).
An abort that arrives after the operation's first host turn — an immediate, a timer, a sibling fs
completion — is too late in rifty: the write completes `ok` with its data, a caller's-fd read
delivers its bytes (the fd's position moved), a path read (no effect on the file) is still checked
at completion, `ABORT_ERR`. Node, whose open is its own round trip, depends on where the call is made
(the table «By calling context» below). Node checks `aborted` before each 512 KiB chunk of a read or a
write and can stop mid-way; rifty performs the operation whole: a write and a caller's-fd read check
a fixed number of times, a path read as often as Node's but on bytes already read (it stops nothing
mid-way). Two more rows of the same round: a write reads `signal`/`aborted` before its open (Node
after it), and a read takes its bytes in its one store call, before Node's late reads. And a read
that fails in the store for a reason other than a directory's `EISDIR` (non-writing flag) or a
non-readable flag's `EBADF` reports that failure even if the signal was aborted: rifty's one store
call cannot tell whether it failed before or after the open; Node, which opens first, reports
`ABORT_ERR` when the failure came after its open (fault rows, `fs-signal.fault.test.ts`, through the
real sync-RPC seam: an `EIO` on the read, rifty `EIO` both; the file unlinked by another party after
its first chunk of 3 MiB, rifty `ENOENT` both; Node `EIO` / `ok` live, `ABORT_ERR` aborted, the file
unlinked inside the `aborted` getter once a chunk was read: program, contexts and counts in
`fs-signal.fault.test-helper.ts`, run in real Node by that test).
Rows (`tools/node-parity-runner/cases/fs/file-signal-too-late-program.ts`; in-process, isolate
`abort-event-target.test.ts`, Workbench and SDK `node-file-parity` rows `fs-signal-too-late-*`) pin
rifty's line, red when rounds are modelled; of Node they assert only its line where it held in every
run below; where Node races (`node.invariant`, one declaration for every carrier) the invariant every
measured run kept, of live Node's line and rifty's (2026-12-07, `t3/determined-outcomes`: 200 more runs
idle and 200 on one core shared with a spinner kept it; one stalled run gave rifty's `sibling-callback` line). Node v24.16.0,
900 runs at 16 parallel (load 6→15) + 300 sequential (load 15→7), 2026-11-29; the rows added in
review round 1 of #494: 900 at 16 parallel (load 9→16) and 300 sequential (load 14→10; the
callback getter row 300 sequential):

| program | Node (parallel / sequential) | asserted of Node | rifty |
|---|---|---|---|
| A: `Promise.allSettled([promises.readFile('missing', {signal}).catch(abort), promises.writeFile('h.txt', 'new', {signal})])` (main module) | `ENOENT ABORT_ERR ""` 894 / 299; `ENOENT ok "new"` 6 / 1 | — | `ENOENT ok "new"` |
| B: `readFile` r1, `writeFile` w, `readFile` r2 share a signal; r1's callback aborts | `w=ok r1=ok r2=ok "new"` 896 / 300; `w=ABORT_ERR r1=ok r2=ok ""` 3 / 0; `w=ok r1=ok r2=ABORT_ERR "new"` 1 / 0 (review: 895/4/1, 295/3/2 at load ≈30) | — | `w=ok r1=ok r2=ABORT_ERR "new"` |
| S2: `readFile(fd, {signal})`, abort in an immediate, then `readSync(fd)` (after an fs turn) | `ok "" next=6` 900 / 300 | the fd is not read (`next=6`) | `ok "abcdef" next=0` |
| `writeFile` (`w`) / `appendFile` (`a`), callback and promise, abort in an immediate (after an fs turn) | `ABORT_ERR`; `w` "", `a` "old" 900 / 300 | no data written | `ok`; `new`, `old+` |
| `fs.promises.writeFile` whose signal's `aborted` throws on its 2nd read | `G getter reads=2 ""` 900 / 300 | throws after the open (file opened) | `G getter reads=2 "old"` |
| callback `fs.writeFile` whose signal's `aborted` throws on its 2nd read | no stdout, exit 1 (uncaught) 300 sequential | its line and exit code | `cb getter`, file `"old"` |
| `fs.promises.readFile` whose 3rd `encoding` read rewrites the file | `I "new" reads=3` 900 / 300 | its line | `I "old" reads=3` |
| `fs.promises.writeFile` of 600 KiB, `aborted` true on its 4th read | `W ABORT_ERR size=524288 checks=4` 900 / 300 | its line | `W ok size=614400 checks=3` |
| `fs.readFile(fd)` of 600 KiB, `aborted` true on its 2nd read | `F ok 524288 rest=90112 checks=2` 900 / 300 | its line | `F ok 614400 rest=0 checks=1` |
| `fs.readFile(fd)` of an empty file the first `aborted` read grows by 600 KiB | `G ok 614400 checks=11` 900 / 300 | its line | `G ok 614400 checks=1` |

The late option reads (`signal`, `encoding`; promise form) run in the operation's turn: a `signal` put
into `options` by a `setImmediate` after `fs.promises.readFile('a', o)` is missed (Node `ABORT_ERR`,
rifty `ok`; main ignores signals), an `encoding` changed to `'hex'` there too (Node `616263`, rifty and
main `abc`). Review round 4 of PR #494: the call made from an fs completion, one run per cell.

By calling context (the one place this is stated): `abort()` in a `setImmediate` queued right after
the call, Node v24.16.0, WSL2 Linux x64, writes that ended `ok` with their data of 300 (the rest
`ABORT_ERR`, no data):

| call made from | `fs.writeFile(cb)` | `fs.promises.writeFile` | path reads, both forms |
|---|---|---|---|
| an fs completion (`fs.stat` callback) | 0, 0; review 0 | 0, 0; review 0 | `ABORT_ERR` 300 |
| a timer | 3, 3; review 38 | 1, 1; review 89 | `ABORT_ERR` 300 |
| an immediate | 0, 2; review 16 | 0, 1; review 71 | `ABORT_ERR` 300 |

Two runs of `reference/fs-signal-abort-context-probe.cjs` (sequential, 1-minute load 6.8, 7.1);
«review»: round 3 of PR #494, its own program (load 15.9→21.7), not kept here. Called from an fs
completion Node stops in every measured run; from a timer or an immediate it races and the share
moves with load and program. Other contexts were not measured with this program.

Not pinned, races in Node: the write row called from the main module (callback `writeFile` `ok`,
written, 115/300); an abort in a 0 ms timer (`ok` 260–292/300,
`reference/fs-signal-abort-after-call-probe.cjs`). At the process end (`file-signal-exit-program.ts`)
Node's files race its pool, its data never lands (`written=false` 900/900, 300/300); an abort
inside an `'exit'` listener is too late in rifty (it ran the writes before the listeners).

Workbench per-call cost of the no-signal path after this unit: not established, no equal-load pair
(numbers in PR #494); SDK: no difference in two pairs.

### Completion order (PR #586 review, 2026-12-06)

The same root seen from another call's completion: a multi-round operation completes after
one-round work queued beside it in Node, before it here — in Node mostly, not always: Node v24.16.0
linux-x64 `stat readFile` 297/300 by a reviewer (`readFile stat` 3/300; 50/50 on one loaded CPU),
300/300 here; guest = `exec`, Node's rare order every run:

| from an fs callback | Node (mostly) | guest |
|---|---|---|
| `fs.readFile(f, cb('readFile')); fs.stat(f, cb('stat'))` | `stat readFile` | `readFile stat` |

Not pinned (no fs row yet). Beside `promisify(zlib.gzip)('x')` Node races (`gzip readFile` 91/100 here,
146/200 by a reviewer): the guest's `readFile gzip` is one of Node's orders.

## Question

Does rifty model Node's round count per operation (open/write/close turns), or is one turn per
operation the declared ceiling with these rows ⚠️? Settled by unit 4's turn shape and a re-run of
the probe on it.

Answered in part 2026-11-29 — the user (manager thread 846de647): «ок» on the second of the two
options the manager put under «Вопрос к вам: моделировать ли заходы Node для каждой операции `fs`.»
— «Оставить два хода и объявить это пределом. Расхождение остаётся только во времени срабатывания
отмены; результат всегда согласован с диском.»

The manager's reading, not the user's words:

- «два хода» = the turn shape unit 4 landed (PR #468): one operation turn and one completion turn
  per operation (`packages/runtime-js/src/builtins/fs-io-turn.ts`), not Node's round per syscall.
  It stays, as a declared ceiling.
- **What the user was shown, and what not.** The question was put while the `signal` option of
  `readFile`/`writeFile`/`appendFile` was under review, and the quoted premise («только во времени
  срабатывания отмены … согласован с диском») describes that case only: an abort that arrives after
  the operation's first host turn is too late in rifty (unit 7's Acceptance 5a, `reference/fs-async-op-io-rounds/unit-7-fs-signal.md`; that work had not
  landed on main then — it has since, PR #494, with its section here). The premise does **not** hold for
  this item's own rows, which the manager's message did not put before the user: the first table
  row above, and callback `appendFile` with it (a buffer mutated in a `setImmediate` after the
  call: in Node a race by calling context — Correction above — rifty the bytes it read when its
  operation turn ran, before the immediate — `docs/public/compat/fs.md` «Buffer mutated while an async write is pending» ⚠️,
  declared, no test pins it) and `writeFile` followed by
  `process.exit()` in one tick (Node leaves the file empty, rifty writes the data —
  `docs/public/compat/fs.md` «Async completion turn» ⚠️). Those are differences in file content,
  declared since PR #468; whether the «ок» covers them is the user's to say — asked 2026-11-29,
  answered the same day (next block).
- The other table rows: row 2 is stale — callback `appendFile` exists since PR #468 and runs
  through the same single turn as callback `writeFile`, so it is in row 1's class (rifty's side not
  re-measured); its `FileHandle.*` entries are still missing. Row 3 is a race in Node itself. Row 4
  (an open `WriteStream`) belongs to `runtime-js/fs-write-stream-node-source`.
- The rule for what may be declared under the ceiling is the manager's (`reference/fs-async-op-io-rounds/unit-7-fs-signal.md`,
  Decisions): rifty never reports a result that contradicts what it did to the file or the fd.
- Return condition, replacing «Trigger: unit 4 landing» above (unit 4 is done; the probe was not
  re-run on its turn shape): the manager's plan stated with the option is to return to Node's
  rounds together with the deferred question `runtime-js/fs-js-layer-from-node-sources` (Node's
  `lib/fs.js` over a binding makes one round per binding call); a program that refills a pooled
  buffer before its write settles still reopens this item earlier.

Answered 2026-11-29, the two file-content rows — the user (manager thread 846de647): «с
рекомендациями согласен» on the manager's message of two blocks; the fs block, whole (the other
block, «Как код Node попадает в браузерную сборку», is not quoted in this file):

> «Два хода» в `fs`. Ваше «ок» было на формулировку «расходится только время отмены», а она
> неполная: в двух случаях расходится содержимое файла.
> — Программа меняет буфер в `setImmediate` сразу после `writeFile`: Node пишет изменённые байты,
> rifty — прежние.
> — `writeFile` и сразу `process.exit()`: Node оставляет файл пустым, rifty записывает данные.
> Оба случая объявлены в таблице совместимости. Рекомендую оставить и вернуться к ним, когда будем
> брать `fs` из исходников Node.

The manager's reading, not the user's words:

- The two rows stay declared ⚠️ under this item (`docs/public/compat/fs.md` «Buffer mutated while
  an async write is pending», «Async completion turn»); no work on them now.
- **The first row of the quoted block overstates Node** (found by PR #503's review, after the
  answer): «Node пишет изменённые байты» is a race in Node by calling context (Correction above,
  the one statement of the result). The second row holds as shown: `writeFile` then
  `process.exit()` left 0 bytes in every run of PR #503's round-1 review (the reviewer 30/30 on
  each of three variants, one delegate 15/15, the other 40/40).
- The answer was given on the overstated premise. The correction was put to the user afterwards,
  in the manager's report of 2026-11-29 in the same thread («Ваш ответ «оставить» считаю в силе …
  Если поправка что-то меняет — скажите»). Keeping the answer as given is the manager's reading,
  reversible; no reply from the user to the correction is recorded.
- The block named `writeFile` only. Callback `appendFile` and `fs.promises.writeFile`/`appendFile`
  are the same class by code (one operation turn); they were not named to the user. For
  `appendFile` then `process.exit()` Node leaves the file unchanged, not empty (a reviewer, 20 runs
  on a file holding `old`).
- The same message carried a second recommendation («Как код Node попадает в браузерную сборку»),
  so «рекомендациями» is plural; that answer is to be recorded with unit E (PR #482, open: its
  ADR and item still call the choice the user's to make).
- Return: as the quoted block says, with `runtime-js/fs-js-layer-from-node-sources` (the «Return
  condition» bullet above says the same); the earlier reopen condition (a program that refills a
  pooled buffer before its write settles) stands.

## Challenge

challenge: 2026-11-29 — the user's partial answer recorded; a fresh reviewer (PR #493) found that the premise quoted to the user fails for this item's own rows; premise critic when the question is taken up (README §Challenge). 2026-11-29, second answer (PR #503): its premise was checked by that PR's outside review (the reviewer and two delegates, real Node) — the `setImmediate` row was overstated (Correction above), the exit row holds
