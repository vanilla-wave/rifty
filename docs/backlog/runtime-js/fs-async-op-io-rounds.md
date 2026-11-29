---
area: runtime-js
status: draft
title: A multi-round async fs operation reads the caller's buffer, and its abort signal, as late as Node's rounds do
created: 2026-11-26
why: Node's writeFile is open + write + close, each a threadpool round, so a buffer mutation or an abort in a setImmediate (or a sibling fs completion) after the call still reaches it; a single I/O turn per operation (fs-callbacks-io-turn) does not
sources: [docs/backlog/runtime-js/reference/fs-async-op-io-rounds/moment.cjs, packages/runtime-js/src/builtins/fs-io-turn.ts, tools/node-parity-runner/cases/fs/async-write-buffer-moment.case.ts, tools/node-parity-runner/cases/fs/file-signal-too-late-program.ts, docs/backlog/runtime-js/reference/fs-signal-abort-after-call-probe.cjs, PR-472]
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

### `signal` (PR #472, unit `distribution/isolate-stream-core-abort-controller`, 2026-11-29)

The same root for `readFile`/`writeFile`/`appendFile` `signal`. PR #472's rule (manager's decision,
reversible): rifty never reports a result that contradicts what it did to the file or the fd. So an
abort that arrives after the operation's first host turn — from an immediate, a timer or a sibling
fs completion — is too late in rifty: the write completes `ok` with its data, a caller's-fd read
delivers its bytes (the fd's position moved); a path read (no effect on the file) is still checked
at completion, `ABORT_ERR`. Node, whose open is its own round trip, stops there (`ABORT_ERR`, the
open alone) or has already finished. Pinned, Node's line next to rifty's, on every host
(`file-signal-too-late-program.ts`: in-process `file-signal-too-late.test.ts`, isolate
`abort-event-target.test.ts`, Workbench and SDK `node-file-parity` rows `fs-signal-too-late-*`);
they go red when rounds are modelled. Node v24.16.0, 300 runs each (sequential, load ~15; the review
measured A 299/300 at 16 parallel):

| program | Node | rifty |
|---|---|---|
| A: `Promise.allSettled([promises.readFile('missing', {signal}).catch(abort), promises.writeFile('h.txt', 'new', {signal})])` (main module) | `ENOENT ABORT_ERR ""` (300/300) | `ENOENT ok "new"` |
| B: `readFile` r1, `writeFile` w, `readFile` r2 share a signal; r1's callback aborts | `w=ok r1=ok r2=ok "new"` (300/300 at 16 parallel and sequential; a race under load: `w=ABORT_ERR r1=ok r2=ok ""` 3/300 at load 8→40, review round 2 — pinned as Node's set) | `w=ok r1=ok r2=ABORT_ERR "new"` |
| S2: `readFile(fd, {signal})`, abort in an immediate, then `readSync(fd)` (after an fs turn) | `ok "" next=6` (300/300) | `ok "abcdef" next=0` |
| `writeFile` (`w`) / `appendFile` (`a`), callback and promise, abort in an immediate (after an fs turn) | `ABORT_ERR`; `w` "", `a` "old" (300/300) | `ok`; `new`, `old+` |

Races in Node, not pinned: the last row from the main module (callback `writeFile` `ok`, written,
115/300); an abort in a 0 ms timer (`ok` 260–292/300, `reference/fs-signal-abort-after-call-probe.cjs`).

## Question

Does rifty model Node's round count per operation (open/write/close turns), or is one turn per
operation the declared ceiling with these rows ⚠️? Settled by unit 4's turn shape and a re-run of
the probe on it.

## Challenge

challenge: 2026-11-26 — finding capture; no premise critic (README §Challenge)
