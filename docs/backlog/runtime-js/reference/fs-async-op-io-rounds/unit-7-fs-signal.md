# Unit 7's `fs` `signal` acceptance and decisions

Verbatim from `distribution/isolate-stream-core-abort-controller` (goal `node-streams-as-in-node`
unit 7), deleted 2026-12-01 as delivered (PRs #472, #494). Kept because
`runtime-js/fs-async-op-io-rounds` and `runtime-js/signal-apis-as-node` cite «Acceptance 5a» and these
decisions. `→ I3` is goal `isolate-guest-web-api`'s invariant.

## Acceptance 5a

5a. On top of #468, every host: `validateAbortSignal` + Node's `checkAborted` in `fs.readFile`/
   `writeFile`/`appendFile` and `fs.promises.readFile`/`writeFile`/`appendFile`, never reporting a
   result that contradicts what rifty did to the file or the fd: at the call; a write's before the
   write (its open done); a caller's-fd read's before the read; a path read's at completion. One body
   with or without a signal (a live, never-aborted signal is no signal: matrix
   `fs/file-signal-live-equals-none`); a path read makes main's one store call; a directory's
   `EISDIR` (non-writing flag) and a non-readable flag's `EBADF` wait for the check (after Node's
   open), any other store failure is reported as it is; a signal adds no store call (`fs-signal-vfs-calls.test.ts`). One function runs a submitted call's
   checks, then its operation — its turn's, or the process end's (`exit()`). A call without a signal
   is main's (also under altered globals: `fs/no-signal-altered-globals`; the encoded read decodes the
   store's own bytes, no copy: `fs-read-store-bytes.test.ts`), except, towards Node: a non-int32 number as a path and a caller's fd to a promise form
   are `ERR_INVALID_ARG_TYPE`; `promises.readFile(…, { encoding: 'buffer' })` of a directory, with
   `w`/`a` or of a missing file with a creating flag is `ERR_UNKNOWN_ENCODING`; `promises.readFile` with
   an encoding calls `Buffer.alloc` live (`StringDecoder`), as Node's (stacks re-derived:
   `fs-no-signal-stacks`). Equal to Node: a bad
   `signal` (`ERR_INVALID_ARG_TYPE`, `{}` included), aborted before the call (`AbortError`, nothing
   written), `abort()` in the same tick or a microtask (a write: only what its open made, `w` empty,
   `a` as it was), a path read aborted in an immediate, after completion (no effect), a directory, a
   missing directory, `encoding: 'buffer'` per form,
   `process.exit()` after aborting submitted writes, Node's read counts of `options.signal` and, for
   path reads, of `aborted` (counted on bytes already read) (Node 300/300 per row). Declared, one
   class (owner `runtime-js/fs-async-op-io-rounds`): an abort after the operation's first host turn —
   an immediate, a timer, a sibling fs completion — is too late in rifty: the write completes `ok`
   with its data, a caller's-fd read delivers its bytes; Node, whose open is its own round trip, stops
   when called from an fs completion and races from a timer or an immediate (counts: that item); a path read sharing such a signal is `ABORT_ERR` where Node's
   has finished `ok`; Node checks before each 512 KiB chunk and can stop mid-way, rifty performs the
   operation whole (a write and an fd read check a fixed number of times); a write reads its signal
   before its open; a read takes its bytes before Node's late reads; a store failure other than those
   two is reported even when aborted (fault rows: `EIO`, a file unlinked mid-read). Proof: parity `fs/file-signal`
   over the in-process host, the isolate rows and Workbench/SDK `node-file-parity` row
   `fs-file-signal`; the declared rows (`file-signal-too-late-program.ts`, `node-file-parity`
   `fs-signal-too-late-*`) on the same four. On the SDK only the exit-listener row proves the
   after-exit outcome (`fs-signal-exit` is pinned to its unsupported-child error). → I3

## Decisions

- 2026-11-26 — manager: `events` surface and `timers/promises` are other carriers of I3; `events.once`
  and fs `signal` (on #468) here, the write-after-call remainder declared; `addAbortListener` with
  `kResistStopPropagation` through a binding; until #468 is in main the PR stays draft.
- 2026-11-29 — agent: a write checks `signal` when its operation runs (Node's check after its open):
  aborted, the open alone, so same tick and microtask equal Node; the remainder shrinks to an abort
  in an immediate (live Node 300/300 per row, PR #472).
- 2026-11-29 — manager (review round 1, reversible): rifty never reports a result that contradicts
  what it did to the file or the fd — no check after a write or an fd read has run; the difference
  from Node is one declared class owned by `runtime-js/fs-async-op-io-rounds` (rounds per operation
  go to the user as a question).
- 2026-11-29 — manager (review round 2): one function runs a submitted fs call (checks, then
  operation) for its turn and the process end; a path read's phases are by position (open, then all
  after it), not by an error's label.
- 2026-11-29 — manager (after three review rounds on it): Acceptance 5a is delivered by unit 7's
  second PR, #494 (`t3/fs-signal-as-node-2`; it replaces #492, which GitHub closed as merged without
  its content landing); #472 shipped the classes with `fs` `signal` declared not honoured (its guard
  rows went with #494).
