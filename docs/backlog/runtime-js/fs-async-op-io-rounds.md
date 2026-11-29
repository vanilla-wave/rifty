---
area: runtime-js
status: draft
title: A multi-round async fs operation reads the caller's buffer as late as Node's last round before the write
created: 2026-11-26
why: Node's writeFile is open + write + close, each a threadpool round, so a buffer mutation in a setImmediate after the call still lands in the file; a single I/O turn per operation (fs-callbacks-io-turn) does not reach it
sources: [docs/backlog/runtime-js/reference/fs-async-op-io-rounds/moment.cjs, packages/runtime-js/src/builtins/fs-io-turn.ts, tools/node-parity-runner/cases/fs/async-write-buffer-moment.case.ts]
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
| `fs.promises.writeFile`, `fs.promises.appendFile`, `fs.writeFile(cb)` | 9,9,9 (60/60) | 1,2,3 |
| `fs.appendFile(cb)`, `FileHandle.writeFile`, `FileHandle.write` | 9,9,9 (60/60; `FileHandle.writeFile` with a `nextTick` mutation 1,2,3 in 2/30) | missing |
| `fs.write(fd, cb)` (one round) | races: 1,2,3 in 28/30 on one run, 9,9,9 in 30/30 on a later one | 1,2,3 |
| open `fs.WriteStream` `write()` | 9,9,9 (60/60) | 1,2,3 |

rifty measured in-process (`inproc.mts` of `docs/backlog/epics/node-streams-as-in-node/reference/`),
isolate (`runCode`), COI Workbench and no-COI SDK (`tests/*/node-file-parity.spec.ts` with the probe
as a temporary program): the same rows on all four. Unit 4's author measured (Node, 20 runs):
`writeFile` 9,9,9 at a mutation right after / in a microtask / in `setImmediate`; `write(fd)` 9,9,9 /
9,9,9 / 1,2,3. Which mutations land past the first round races in Node; the `setImmediate` row of
the whole-file entries does not in 60 runs. Owner: runtime-js fs. Trigger: unit 4 landing (then
re-measure on its turn), or a program refilling a pooled buffer before its write settles. Compat:
`fs.md` ⚠️ row on async writes.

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
  call: Node writes the mutated bytes, rifty the bytes it read when its operation turn ran, before
  the immediate — `docs/public/compat/fs.md` «Buffer mutated while an async write is pending» ⚠️,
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
рекомендациями согласен» on the manager's block, shown whole:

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
- The block named `writeFile` only. Callback `appendFile` and `fs.promises.writeFile`/`appendFile`
  are the same class by code (one operation turn); they were not named to the user.
- The same message carried a second recommendation («Как код Node попадает в браузерную сборку»),
  so «рекомендациями» is plural; that answer is recorded with unit E (PR #482, ADR-0580).
- Return: as the block above says, with `runtime-js/fs-js-layer-from-node-sources`; the earlier
  reopen condition (a program that refills a pooled buffer before its write settles) stands.

## Challenge

challenge: 2026-11-29 — the user's partial answer recorded; a fresh reviewer (PR #493) found that the premise quoted to the user fails for this item's own rows; premise critic when the question is taken up (README §Challenge)
