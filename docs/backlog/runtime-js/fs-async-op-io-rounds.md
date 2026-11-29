---
area: runtime-js
status: draft
title: A multi-round async fs operation reads the caller's buffer as late as Node's last round before the write
created: 2026-11-26
why: Node's writeFile is open + write + close, each a threadpool round, so a buffer mutation in a setImmediate after the call can still land in the file (a race in Node by calling context, Correction in Context); a single I/O turn per operation (fs-callbacks-io-turn) does not reach it
sources: [docs/backlog/runtime-js/reference/fs-async-op-io-rounds/moment.cjs, docs/backlog/runtime-js/reference/fs-async-op-io-rounds/context.cjs, docs/backlog/runtime-js/reference/fs-async-op-io-rounds/context-runs-2026-11-29.txt, packages/runtime-js/src/builtins/fs-io-turn.ts, tools/node-parity-runner/cases/fs/async-write-buffer-moment.case.ts]
code: [packages/runtime-js/src/builtins/fs.ts, packages/runtime-js/src/builtins/fs-streams.ts]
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
  the operation's first host turn is too late in rifty (unit 7's Acceptance 5a; that work has not
  landed on main — its section comes to this item with its PR). The premise does **not** hold for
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
- The rule for what may be declared under the ceiling is the manager's (unit 7's contract,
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
