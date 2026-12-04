# Unit 8c-i: measurements and probes (PR #516)

Node v24.16.0, linux-x64, 2026-12-01. «Main» is `0c56bb4d6` (`guest.js` byte-identical on PR #471's `8846056be`).

## What the memory limit is charged for (`floor.mjs`, 4 runs a row, `memoryLimitMb: 9`)

| `guest.js` | captured top-level names | bytes | runs |
|---|---|---|---|
| main | 2937 | 7 575 592 | 4/4 |
| main + a comment of 1 024 / 4 096 / 8 192 B | 2937 | 7 583 784 the last | 4/4 each |
| main + 12 288 / 16 384 B, 32–192 KiB | 2937 | 7 587 880 the first | 0/4 each |
| the core, verbatim | 2884 | 7 745 447 | 0/4 |
| the core whitespace-minified | — | 7 642 876 | 0/4 |
| the core, `createStreamCore` not called | 2884 | — | 0/4 |
| the core, whole bundle whitespace-minified | 2884 | 5 267 418 | 4/4 (and 4/4 at 8) |
| the same padded to 7 575 592 and 7 591 976 | 2884 | | 4/4 each |

After the compile: `used_heap_size` 2 025 624 → 2 007 760, `externally_allocated_size` = the file's bytes. So the step is the
text's size, not V8's table of names (which #486 met) and not the core's evaluation.

## Cost (under the shared lock, main → 8c-i, `guest.js` 7 575 592 → 7 746 221 B)

- `runCode('console.log(1)')`, 100 runs a limit: 8 MiB 0 → 0, 9 MiB 100 → 0, 10 and 11 MiB 100 → 100.
- sandbox `exec` of it: 10 MiB 0 → 0, 11 MiB 99 → 100, 12–14 MiB 100 → 100. Two CPUs not measured.
- again after #471's last change (`guest.js` 7 748 568 B), 8c-i alone: `runCode` 8 and 9: 0, 10 and 11: 100; `exec` 10: 0, 11–14: 100.
- over the template layer (main `004c01d4a`, `guest.js` 7 772 814 B): `runCode` 8 and 9: 0, 10 and 11: 100; `exec` 10 and 11: 0, 12–14: 100; on
  two CPUs the same but `exec` 11: 3.
- warm `runCode('1')`, 100 timed calls, median, three alternating runs: 34.88 / 34.99 / 34.92 → 35.32 / 35.57 / 35.53 ms.

## Embedding: verbatim or `node:events`' route

ADR-0575 §7's table (229 functions reachable from `require('stream')`). The comparison is a test row now:
`isolate-host/tests/fixtures/stream-core/functions.cjs`. The other route was built once: `esbuild.transform(text, { keepNames: true })`
in the plugin's `onLoad`, then bundled.

## Tick order and the libraries (`tick-libraries.mts`)

10 carrier programs and 14 office-library programs: live Node with rifty's ticks gives live Node's exit, stdout, stderr and files on all
24, three runs each. `exceljs typed-arrays.cjs` exits 1 on both.

## Mutants of the wiring (all killed; rebuilt guest, `stream-core`'s «this realm» and `cases/stream`, `abort-event-target`'s matrices)

| mutant | red |
|---|---|
| `internal/event_target` from `bindings.ts` (fresh symbols) | `m9` |
| the web-stream classes as captured at creation | `own-web-streams` |
| `stream/promises` left as `builtins/index.ts` registers it | `m7`, `m9`, `m10`, `captured`, `members`, `collisions` |
| the core created before `Blob`/`EventTarget`/`Abort*` are installed | 20 rows (8a throws by name there since its round 5) |

On the final shape, `stream-core-selection.test.ts`: a clone of the primordials handed to the text, the core created before the ceilings,
the text of another file, the text sloppy: 4 of 4 killed. `stream-members.ts`, `stream-objects` and `stream-core`: 4 of 4.
Review round 1 (source mutants, the suite's own rebuild): the members as reviewed (false from `end()`), no `closed`, no `writableFinished`,
`writableFinished` from `end()`, no stdin member, the setter ignored (`stream-lifecycle`); no delegation to the core's accessor, no fallback strategy, the
byte strategy counting chunks (`stream-core`): 9 of 9 killed. Selection and wiring on that head: a clone of the primordials,
the core created before the ceilings, the text of another file, the text sloppy, a class read in `setUp()` before the core, `internal/event_target` from
`bindings.ts`, the web classes as captured, `stream/promises` not registered: 8 of 8 killed. Not repeated: `hand-written-core`, `g-duplex`, the members' first four.

## Pins that moved

- exit differential (7058 cells, `exit-differential.test.ts`): 1021 → 603 pins. 418 stream pins went because the cell is Node's now; 2
  (`stream:cleared:iterating/pushEnd`, `/resumePushEnd`, `[e]`) hold the order live Node gives with rifty's ticks; the other 601 pins are
  untouched, and no unpinned cell differs.
- before exit (2629 programs): equal to live Node 326 → 2510; 118 pinned to the tick order, 1 to inspect; none that equalled Node differs.
  The recorded `main` column is gone: the oracle is live Node.
- `next-tick-order.test.ts`, the two rows that run streams: `review-map` (`exec`, `runCode`) and `review-pipeline` (`runCode`) hold the
  line live Node gives with rifty's ticks; `review-pipeline` by `exec` has `done` one link earlier, as on main. Live Node with rifty's
  ticks gives that line when one promise callback runs at the second link, at no other of 1–7; the callback is not identified.

## The members of `fs.WriteStream` (review round 1, B1)

29 states × 36 operations = 1044 cells (`isolate-host/tests/fixtures/stream-core/stream-lifecycle.cjs`), no clock; the oracle is any of four
live-Node columns (two ordinary, two with one busy pool thread: 5 of 1956 cells differ between them, all in whether the bytes had landed at
the callback). The same built guest, only these members' text changed; `false`, `early`, `hang` = the forbidden outcomes; lost = main equals
Node and the form does not.

| form | equal | hang | false | early | lost |
|---|---|---|---|---|---|
| main (rifty's streams, no member) | 200 | 218 | 16 | 4 | - |
| `writable` as Node's: false from `end()` (the reviewed head) | 691 | 34 | 211 | 20 | 42 |
| true until finished or failed, then false | 682 | 50 | 191 | 0 | 13 |
| `!finishEmitted && !closeEmitted` (a reviewer's) | 677 | 54 | 178 | 0 | 10 |
| true until finished, failed or destroyed, then undefined | 631 | 238 | 38 | 0 | 8 |
| none | 599 | 226 | 30 | 0 | 16 |
| only under `Symbol.for('nodejs.stream.writable')` | 672 | 218 | 30 | 0 | 0 |
| true while live, else undefined | 688 | 218 | 30 | 0 | 0 |
| that, with `closed` and `writableFinished` | 784 | 7 | 32 | 0 | 0 |
| that, with false once closed (**taken**) | 793 | 7 | 32 | 0 | 0 |
| that (not false once closed), `closed` from `destroy()` on | 779 | 5 | 20 | 0 | 10 |

Without any member legacy `Stream.prototype.pipe` writes nothing (`if (dest.writable)`). Of the taken form's cells, 93 give
`ERR_STREAM_PREMATURE_CLOSE` where Node gives something else (88 the stream's own error).
