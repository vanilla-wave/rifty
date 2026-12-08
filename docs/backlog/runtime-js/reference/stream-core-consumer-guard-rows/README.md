# Unit 8b's consumer rows

What guards the core swap (unit 8c): regression rows for every internal stream consumer and every non-stream
object guest stream functions meet, on four hosts. They are the programs `g-*.cjs` in
`packages/isolate-host/tests/fixtures/streams-scenario/` (`stream-consumers.ts`, `stream-consumer-pins.ts`),
and the two C6 probes in `tests/browser-unit/file-stdout.spec.ts`; this file is their documentation, and
`mutants.json` + `run.mjs` (below) the mutation table. Unit 8b: PR #496; its contract is deleted on done.

## Consumers

Inventory from `packages/*/src` at `d57f31f18`: every construction, subclass, pipe, and
`finished`/`pipeline`/`destroy`/`end`/`'error'`/stream-state read on a stream or stream-like object,
and every object guest stream functions may receive. The map's list was the floor; a fresh review
added C17–C27. Hosts: IP in-process (parity runner), ISO isolate guest, WB Workbench (COI), SDK
(no-COI).

| # | consumer | code | hosts |
|---|---|---|---|
| C1 | same-realm child stdout/stderr `Readable`, stdin `Writable` | `child_process.ts:475-476`, `child_process-exec.ts:71`, `_readableState.ended` `:188` | IP (`node`); IP, WB, SDK for a non-`node` command: `kill` (`:497-503`), a missing one (`:383-388,445`) |
| C2 | kernel Worker child stdout/stderr, stdin | `kernel/process-manager.ts:700-701,811-814`, `kernel/worker-stdin-writer.ts:7` | WB |
| C3 | no-COI child stdout/stderr, stdin | `ipc/no-coi-child-process.ts:48-50` | SDK |
| C4 | failed-spawn ended streams | `child_process.ts:323` | IP, WB, SDK |
| C5 | Worker stdout/stderr, piped into the owner's `process.stdout` | `worker_threads-stdio.ts:36,41-42`, `worker_threads.ts:161` | IP (`worker-env` kind), WB; SDK loud |
| C6 | file `process.stdout` `Writable` | `process-file-stdout.ts:16`; the shell's `>` (`shell.ts:846` → `owner-child-node-executor.ts:207`) and `stdoutIsFile` (`child_process.ts:429`) | WB |
| C7 | `zlib.Gzip extends Transform`, own `destroy()`, no backpressure (`zlib.ts:270-282`) | `zlib.ts:243,306` | IP, WB, SDK |
| C8 | `IncomingMessage`, `IncomingMessageFromFetch` | `net/http/request.ts:229,272` | IP, WB, SDK |
| C9 | `ServerResponse` (`EventEmitter`, Promise `write`) | `net/http/response.ts:40,259` | IP, WB, SDK |
| C10 | `ClientRequest` (plain `EventEmitter` object) | `net/http/server.ts:297,622-660` | IP, WB, SDK |
| C11 | `req.socket`/client `res.socket` `PortRegistrySocket` | `net/http/request.ts:90,280` | IP, WB, SDK |
| C12 | upgrade sockets: server `WebSocketUpgradeSocket`, client `WebSocketClientSocket` | `net/http/upgrade-socket.ts:49,59-61,383` | IP, WB, SDK |
| C13 | `process.stdout`/`stderr` | `process-stdio-writer.ts:18` | all |
| C14 | `process.stdin` (loud `pipe`/`read`/iterator) | `process-stdin-reader.ts:28` | all |
| C15 | isolate loud classes on the core | isolate-guest `ceiling-zlib.ts:46`, `egress-net.ts:95`, `egress-http.ts:303-327` | ISO |
| C16 | `readline.Interface` over an input stream | `null-net-stubs.ts` | all |
| C17 | `exec`/`execFile` buffered output (`setEncoding`, `'data'`, `maxBuffer`) | `child_process-output.ts:174-186` | IP, WB, SDK |
| C18 | `stdio: 'inherit'` and a stream in a stdio slot (`write`/`'data'`/`'end'` on guest objects) | `child_process-worker.ts:310-350`, `child_process.ts:534-539` | IP, WB, SDK |
| C19 | child keepalive released on `'close'`/`'finish'`/`'end'` | `internal/child-pipe-reference.ts:41-42` | IP, WB, SDK |
| C20 | `execSync` output (Workbench owner; nested, `'data'` within a microtask after exit) | `workbench/src/workers/owner-child-node-executor.ts:157-160`, `ipc/recursive-runner.ts:140-160` | WB (IP, SDK: their outcome pinned) |
| C21 | Workbench-internal `'data'` readers of C2 | `owner-child-dev-server.ts:184`, `ts-lsp-owner-relay.ts:165-169`, `workbench-browser-owner.ts:196`, glue `bin-executor.ts`, `run-foreground-child.ts` | WB |
| C22 | `git` http drains `IncomingMessageFromFetch` | `git/src/http-plugin.ts:65-90` | WB, SDK |
| C23 | request-body pump reads `readableLength`/`readableHighWaterMark`/`readableEnded`/`'readable'` | `net/http/request.ts:190-226` | IP, WB, SDK |
| C24 | `crypto.createHash`/`createHmac`: plain classes, Node's are `Transform`s | `crypto.ts:13,50` | IP, WB, SDK |
| C25 | WHATWG streams (`Response.body`, `Blob.stream()`, `stream/web`: the host's globals) under `pipeline`/`finished`/`fromWeb`/`toWeb` | `stream-web.ts:1-40` | IP, WB, SDK (Chromium's there); ISO loud (`web-shim.ts:399-427`) |
| C26 | `net.Server` connection socket `HttpFramedSocket` (`EventEmitter`), driven by an in-program `http.get` to its port | `net/net.ts:36,99,160-205` | IP, WB, SDK |
| C27 | `net.Socket` constructible (`HttpFramedSocket`) | `net/net.ts:99` | IP, WB, SDK |
| C28 | a Node `Readable` as a Fetch body (`Response`, `Request`; Fetch asks `stream.isDisturbed`) | `runtime-js/builtins/fetch/platform.ts:6` | IP, WB, SDK; ISO loud |

## Host launchers

| host | rifty launcher | rifty stdin | Node launcher, stdin |
|---|---|---|---|
| IP | `runInRifty`, seeded process, cwd `/app` | empty, ended | `inNode`, empty pipe |
| ISO | sandbox `exec` | none | `inNode`, empty pipe |
| WB | carrier runner: `spawn('node', [program])` from a guest `node` | `ignore` | `inNode`, `ignore` |
| SDK | `project({ root }).run('node <program>')` | none | `inNode`, empty pipe |

## Not rows here

io-internal `compose`/`Readable.from`/`Duplex.from`/adapters (the core
itself: parity `cases/stream`, 8a's differential); fs streams (9r/9w, carrier `c-*`, `m4`, `m5`,
`w1`); `Console` (`console.ts:110`, `write` only; parity `console/*`); `tty.ReadStream`/`WriteStream`
(loud constructors); C21's Workbench products (dev server, LSP) beyond the C2 rows: their e2e lanes;
C22 beyond the C8 client rows: git e2e; a stream other than `process.stdout` in a
stdio slot (C18; by code reading rifty accepts a stream without an fd where Node rejects it, and its same-realm
route drops stdin: owner `runtime-js/child-process-stdio-stream-slot`); `from-web-options` on the renamed Workbench consumer bundle:
8c's (map 8c, ADR-0575 §1) — here it runs on the browser hosts' dev builds (C25).

## Mechanism

Programs `g-*.cjs` in `packages/isolate-host/tests/fixtures/streams-scenario/` (their shared
`row()` text in the fixtures README), listed in `stream-consumers.ts` with the parity-runner kind
each takes in-process. `row(name, subs, ends, run)`: the row prints one `<row>: <sub> => <values>` line
per declared sub, in declared order, when every terminal event named in `ends` arrived; values of one
sub keep event order and record a chunk's type as it arrived; subs never span two event sources whose
order Node does not fix (server vs client, stdout vs stderr vs `'exit'`). Its own deadline, one one-shot
timer (3 s; a child's or a Worker's 10 s; named longer ones where Node itself needs it under load: stdin
`'end'` 10 s, two children in turn 30 s, a 16 MB read 20 s), prints `<row>: TIMEOUT => <ms> ms, no
<ends that did not arrive>` and runs its cleanup (kill the child, close the socket), so a hang is a
named red. What a row records after its line, a process warning and an uncaught error print one line
each (`late: <row>: <sub>`, `warning: <name>`, `uncaught: <error>`) 250 ms after the last row, sorted by
what they are about (one source keeps its own order), then `tail => done`; a program that ends first
prints them before `exit before tail`, so a loud host's error is in its pin (the isolate's `http`/`net`:
`uncaught: NotImplementedError isolate-host.http.createServer`). Anything later prints `after tail: …`
at once (ISO/WB/SDK until `'exit'`; IP's seeded process emits no `'exit'`: `toolchain-build/parity-seeded-process-emits-no-exit`). The programs install
`process.on('uncaughtException')`, so an uncaught error is a row and later rows run; a crash is then
an exit before `tail` or, on IP, a host-level throw the seeded process does not route to the program.
Errors print by `code`, else by rifty's feature, else by name and message (no ports, paths). The
`row()` text is one block, identical in every program, checked against the fixtures README. A row whose
count depends on the machine (how much the kernel's socket buffers took in Node) prints it as `count <n>`:
Node's side masks it (`maskCounts`), rifty's pin keeps its own number.

Per host, per program: Node's whole outcome equals its pin (Node's side asserted); rifty's whole
outcome equals Node's, or the host's pin; and the keys where rifty and Node differ equal the pin's
owned keys exactly. Keys (`rowsOf`, `stream-consumers.ts`): each stdout row, their `order`; each
stderr line, their `stderr: order`; each written file; the exit code; on SDK the run's `status`,
`worker`, `effects`, `failure` (a guard's: the SDK's report of a normal exit, pinned, not copied
from rifty). A guard key cannot become a pin without an owner line in review; 8c may move a pin to
Node's value but changes no guard. Whole outcome: IP stdout (the runner's surface; the run's
stdout before a failure, then `runner rejected => <first line>`); ISO/WB/SDK exit code, stdout,
stderr, written files (`browserMasks` on WB/SDK). One oracle, the carrier's `inNode`, with each
host's stdin (§Host launchers).
Node's pins are per stdin configuration (`CONSUMER_NODE`, `CONSUMER_NODE_STDIN_IGNORE`).

## Hosts

In-process (IP): `tools/node-parity-runner/cases/stream/consumer-guards.test.ts` — stdout only, under the
runner's default bounds (a 1 s post-entry drain cap for in-realm kinds): pinned there are `g-gzip`,
`g-process-stdio`, `g-process-stderr-pipeline`, `g-class-chain`, `g-http-upgrade`, `g-http-abort`,
`g-web-streams`, `g-worker-stdio`, `g-child-release` (one outcome in 50 of 50 runs each). Not pinned, with the reason
beside the skip: `g-child-stdio`, `g-http`, `g-net-server` — slow because rifty waits out its own
TIMEOUT rows (10 s / 3 s for events Node delivers at once: product gaps with owners, not a runner
limit; an in-realm case that needs more than the 1 s cap has no declared bound,
`toolchain-build/parity-in-realm-drain-cap-no-declared-bound`) — and `g-gzip-alone`, whose outcome races in-process. C1's same-realm `node` child has in-process
rows only: `g-child-release` guards its pipe release; its stdio rows (`g-child-stdio`) run nowhere today. ISO
`packages/isolate-host/tests/streams-scenario.test.ts`; WB/SDK the carrier specs
`tests/browser-unit/streams-scenario-consumers.spec.ts`, `tests/no-coi/streams-scenario.spec.ts`; C6 rows in
`tests/browser-unit/file-stdout.spec.ts` (its witness file, its oracle with a real redirected fd).
Every program runs on ISO, WB and SDK (a host gap prints its loud throw: pinned).

## Rows

Rows (each consumer: a normal completion and an error/destroy path; each non-stream object: what
Node's `pipe`/`pipeline`/`finished`/`addAbortSignal`/`Readable.from`/`compose` do with Node's object
— a callback's arguments and its moment, the returned stream's values and events, an abort's
`destroyed` and `'error'`, not acceptance alone):

- `g-child-stdio` (C1, C2, C3, C4, C16–C19): `pipeline(src, child.stdin)` callback; echoed body and
  stdout events through `pipeline(child.stdout, sink)`; stderr `'data'`/`'end'`/`finished`/`'close'`;
  exit/close codes; `stdin.destroyed` and a write after close; `child.stdout.destroy(err)` mid-run
  (the child waits on stdin, so no EPIPE); `child.stdin.destroy()` before a write (the child's
  codes); a failed spawn's ended `stdout`; a missing command (C1 on WB/SDK); `readline` over
  `child.stdout`; `child.stdout.setEncoding` (chunk types); `exec` success, a failing child (`error.code`,
  its stderr) and `maxBuffer` (C17: the error's code, the kept prefix); `stdio: 'inherit'` output landing
  in the parent's stdout; `process.stdout` in a stdio slot (C18); a child unref'd with its stdout open
  (C19); `execSync` success and a failing child's stderr in the thrown error (C20); `kill -USR2 <own pid>`
  (C1's normal path on every host).
  `g-child-release` (C19): the child is still running when its parent, having unref'd it and destroyed
  its pipes, exits; on the isolate `spawn` is loud. Its own program: what it records is the parent's own
  exit (the event, no time).
- `g-worker-stdio` (C5; IP `worker-env`): default pipe into `process.stdout`; `stdout: true` with
  `pipeline(worker.stdout, sink)` and `finished(worker.stderr)`; `worker.stdout.destroy()` mid-run
  then `terminate()`; a worker that throws (`'error'`, its stdout `'end'`).
- `g-gzip` (C7): `pipeline(src, createGzip(), sink)` callback, events, the compressed bytes' sha256
  and the `zlib.gunzip` round trip (`createGunzip` is loud); `gz.destroy(err)` after a write; a failing
  source in `pipeline`; `finished(gz)`; `write()` return values with no reader (backpressure); chunk types.
  `g-gzip-alone`: a Gzip `pipeline` with nothing else holding the loop completes before exit (its own
  program: in-process the outcome races).
- `g-http` (C8–C11, C23): per object (server `req`, `req.socket`, `res`, `ClientRequest`, client `res`,
  client `res.socket`) its class chain and `isReadable`/`isWritable`, then `finished(o)`'s callback
  (arguments, after which event), `addAbortSignal` + abort (`destroyed`, `'error'` code, what the peer
  sees), `Readable.from(o)`/`compose(o)` (values read, or the throw); `pipeline(src, res)` (callback,
  body; its order against the response is measured and pinned only if Node holds it); `Readable.pipe(res)`;
  `pipeline(req, sink)` of a POST body, small and 16 MiB in 1000 chunks through a sink that holds its
  first chunk for 300 ms (C23: how many chunks the sender produced meanwhile, how much the sink holds,
  then every byte by digest); `pipeline(src,
  ClientRequest)`; `pipeline(clientRes, sink)`; `ClientRequest.destroy(err)` before end; client
  `res.destroy()` mid-body (client side and server side separate subs); `new Readable().wrap(clientRes)`,
  `stream/consumers` `text(req)`, `for await` over the client `res` (`Duplex.from(o)` is `compose(o)`
  of one stream); a source of 1000 chunks piped into an unread response reads between 1 and 2× Node's
  (348 on this Linux runner, 29/30: Node fills the loopback socket buffers first; the s5 setup's 56–96
  differs) — `1<=reads<=700`, rifty's own count exact in its pin — then the client reads every byte and the
  `'end'` (digest against the source). `addAbortSignal` rows
  are their own program, `g-http-abort` (an abort listener's throw ends the IP run).
- `g-http-upgrade` (C12): both sockets' chain; `finished(serverSocket)` callback; a handshake and a
  frame through `Readable.pipe(socket)` (bytes and `'end'` the client gets); `socket.destroy(err)`
  (each side's events), the client socket's own `destroy(err)`.
- `g-net-server` (C26, C27): the connection socket's chain; request bytes through `'data'`; a reply
  with `end(data)`; `finished(sock)`; `sock.destroy(err)` (what the client gets); `new net.Socket()`.
- `g-process-stdio` (C13, C14, C16): each process stream's chain; `finished(stdout|stderr)` — how many
  callbacks while open, and what its 'finish' event makes of them; `compose(o)`; `addAbortSignal` + abort
  (events, `destroyed`); `Readable.pipe(process.stdout)` (listeners released, not ended);
  `finished(process.stdin)` after `'end'`; `Readable.from(process.stdin)` values; `process.stdin`'s pull
  APIs (`read`, `pipe`, `'readable'`, async iteration: what each returns or the loud throw); `readline`
  over a `Readable`: lines (the last without `\n`), input listeners after `close`. `g-process-stderr-
  pipeline` (C13): `pipeline(src, process.stderr)` callback and `writableEnded` (rows on stdout).
- `g-duplex-from-writable` (C13, the fs write stream; unit 8c-i): `Duplex.from({ readable, writable })` over `process.stdout`,
  `process.stderr` and `fs.createWriteStream`: the Duplex's `writable`, the write's callback, the file. Equal to Node in-process, in the
  isolate and on Workbench; on the SDK the stdio writes' callbacks never come (`process.stdout.write` there takes none).
- `g-class-chain` (C15, C24, C27): `zlib.*` streams, `net.Socket`, `http.IncomingMessage`/
  `OutgoingMessage`/`ServerResponse`/`ClientRequest`, `crypto.Hash`/`Hmac`: prototype chain against
  `stream.*`, what constructing one does; `pipeline(src, createHash('sha256'))` digest.
- `g-web-streams` (C25): `Readable.fromWeb(new Response(…).body)`, `Readable.fromWeb(blob.stream())`,
  `Readable.toWeb`, `Writable.fromWeb`, `pipeline(webReadable, sink)`, `finished(webReadable)`, a
  reader error through `fromWeb`, a `Readable` as a Fetch body (`Response`/`Request` text, `isDisturbed`
  before and after), `finished` on a Readable that errors, and chunk types; and the parity case `stream/from-web-options` run as a program
  (`g-from-web-options`, its source imported, not copied) on ISO/WB/SDK — on ISO both print the
  web-stream ceiling.
- C6 (WB): rows in `tests/browser-unit/file-stdout.spec.ts` — `pipeline(src, process.stdout)`
  callback, `writableEnded`, a write after it; `finished(process.stdout)` callback — compared as that
  spec compares (the witness file whole, against Node with a real redirected fd); mutants and timing
  as for every row.

### Goal invariants each row group serves

From the deleted contract (goal `node-streams-as-in-node`, `goal.md` §Invariants), for 8c's closing
evidence: the mechanism (one row block, Node's side asserted, per-host pins) → I1, I7; every program
on ISO, WB and SDK, a host gap printing its loud throw → I8; `g-child-stdio` → I1, I7;
`g-child-release` → I1; `g-worker-stdio` → I1, I7; `g-gzip`, `g-gzip-alone` → I1, I6, I7; `g-http`,
`g-http-abort` → I3, I7; `g-http-upgrade`, `g-net-server`, `g-process-stdio`,
`g-process-stderr-pipeline`, `g-web-streams`, `g-from-web-options`, C6's rows → I7; `g-class-chain`
→ I3. Besides, every row of every program above → I7 (the contract's parity case 1; so
`g-class-chain` and `g-child-release` carry I7 too), and Route B with the unmeasured objects, each
with the row that goes red → I7.

## Pins

Every pin row has an owner: an existing item, or a finding filed through `rifty-to-backlog` in
PR #496 (a revealed undeclared gap also gets its compat row: `http.md`, `zlib.md`, `process.md`;
`crypto` has no matrix).

A pin whose owner is `runtime-js/stream-core-node-sources` is 8c's to flip to Node's value; every other pin
keeps its owner; a row with no key in `CONSUMER_PINS.<host>` is a guard. Loud today, and other limits of the hosts:

- the isolate's `child_process`, `worker_threads`, `zlib`, `http`, `https`,
  `net` (`NotImplementedError` `isolate-host.*`, ADR-0557); SDK `worker_threads.Worker`
  (`worker_threads.ts:135`); `zlib.createGunzip`/`createDeflate`/`createInflate` and the other zlib
  stream constructors (`zlib.ts:403`); `process.stdin.pipe`/`read`/`[Symbol.asyncIterator]`
  (`process.stdin.*`); `Worker` `stdin`; `tty.ReadStream`/`WriteStream`; the isolate's web-stream
  globals (`ReadableStream`, `Response`, `Blob.stream`: ceilings, `web-shim.ts:399-427`, ADR-0557).
- C20 on IP: the `exec-sync` kind runs the harness's own runner (`run-in-rifty.ts` `installExecSyncMode`),
  not `owner-child-node-executor.ts`; IP's loud `execSync` is pinned, not counted as C20.
- `http.OutgoingMessage`/`ClientRequest` are `undefined` on the browser hosts' `node:http`: owner
  `net/http-module-export-list` (its compat row).
- C6 on IP, ISO and SDK: `stdoutIsFile` is plumbed on the kernel-Worker route only (and the
  Workbench shell's `>`); no other host gives a file stdout. C2 in-process: the `child-worker` kind's child sees only setup files, not files a program
  writes.
- Chromium 108; the renamed Workbench consumer bundle (8c).

## Timing

Each program's whole outcome is stable — rifty ≥ 50/50 per host; Node ≥ 299/300
sequential and ≥ 299/300 at 16 in parallel, per stdin configuration, on Linux (CI's OS). A key
below that in Node is a declared race on every host: its observed values and frequencies; Node's
value must be one of them and rifty's value one of Node's — never pinned. A key stable in Node and
not in rifty is a pin with an owner (a filed finding), never a race. No row pins ticks against
promise jobs (PR #491's declared difference).

Measured 2026-11-29/30 at the merge of PR #496's branch, before `#485` (host-async keepalive) and repeated
after it only as one run of the whole carrier per host: Node 300 of 300 sequential and 300 of 300 at 16 in
parallel, 14 programs, each stdin kind; rifty 50 of 50 per program and host (in-process: 9 programs).

## In-process runs

The in-process rows' stdout reaches the caller whatever ends the run (a throw, the drain cap, the
Worker's end), read after the run settles: `withRunStdout`, `run-stdout.ts`, for the kinds these rows
use (`cjs`, `http`, `worker-env`; a `node-cli-eval` run prints nothing through it), also out of the
seeded Worker, and the thrown value is never touched. Own test `run-in-rifty-failed-stdout.test.ts` (a
frozen Error, a primitive, a throw from a timer and a microtask, an Error with its own `riftyStdout`, the
drain cap). The runner's bounds are not this unit's.

## Decisions

- Reuse the carrier's programs/specs and the parity runner; no new harness (the manager, 2026-11-29).
- One program per consumer, not one per row: one server/child setup serves its rows, the same file
  runs on every host, and a WB/SDK case costs a page boot (~30 s) per program.
- Per-row ownership over whole-outcome comparison (§Mechanism): 8c flips pins, never guards.
- IP is a stdout-only host; stderr-borne facts are rows (`warnings`); stderr, exit code and files are
  compared on ISO/WB/SDK.
- `finished(s, cb)` on an errored stream rejected its Promise beside the callback until PR #486 round 8: `g-web-streams`
  `uncaught: Error:ferr` was declared on the isolate, COI and SDK and is Node's now (Node v24.16.0 prints no such line; the entries in
  `mutants.json` with that key were recorded before). An error-path row observes events; the programs' `'uncaughtException'`
  handler turns such a rejection into an `uncaught:` key where the host routes it. What throws inside `finished`
  (`finished(webReadable)`: `stream.on is not a function`) stays loud and declared.
- IP runs seeded: in the runner's default mode the program's `process` is the host's real one
  (`docs/process/traps.md` parity-runner-in-process), so its stderr, exit and handlers would be Node's.
- A pin of another owner that the core moves between two non-Node values (the manager, 2026-12-01, an extension of the rule
  «a pin moves to Node's value»; unit 8c-i): it may move only when the new value is what Node's own code produces over rifty's
  unchanged object; each is listed in the PR body with its old line, new line and Node's line; the owner item gets the new line; a
  move that loses loudness is called out in compat. Never a change in the rifty object to get there.
- Named exception to the line above (the manager, 2026-12-01, reversible), as a rule: **an object that is a stream in Node and none of
  the core's in the isolate guest gets members of Node's names there, read from its existing fields; what the core then concludes is
  proven by the lifecycle table, not assumed** (`isolate-host/tests/stream-lifecycle.test.ts`: each object × each state of its life × each
  operation, live Node; a false success, a success before the effect and a hang are tokens of their own). No state object, no method of the
  object changed. The list: `process.stdin` (`readable`; `process.stdout`/`stderr` carried `writable` until they became the core's own streams, `stdio-streams.ts`, 2026-12-07); `isolate-guest/src/guest/stream-members.ts` (the file write stream had three until unit 9-i put Node's class there). Why: Node's core duck-types what it is given and asks for that member. Without it a
  read of `compose(process.stdout)` or of `compose(process.stdin)` never settled where main threw (a hang is not declarable), and
  `Duplex.from({ readable, writable })` over `process.stdout`, which main takes as Node does, refused its writes
  and lost the file. It does not bend an object to a pin: Node's own have it, as an accessor of the class. Each field that moved is
  Node's value (`isWritable` null → true, `writable` undefined → true; `compose`'s `isWritable` false → true); the rows stay pinned for
  their other fields. stdin's: three cells leave Node's value for the named gap of its pull APIs (`finished(compose(stdin))`, the pair
  `{ writable: process.stdin }` ×2), each loud on main; and `Duplex.from({ readable: process.stdin, writable })`, which main constructs and
  whose write side works there, throws that gap at construction (20 cells, `lost`; the manager, 2026-12-01: without the member 20 reads of
  `compose`/`from` over stdin hang silently); owner `process-stdio-writable-end-surface`. Not in the list, with the same
  table: `fs.ReadStream` (every read is the loud ceiling), `crypto.Hash`/`Hmac` (no `on`: every operation is refused).
  Inventory from live Node, operation table and their tests: `isolate-host/tests/stream-objects.test.ts`.
- The manager, 2026-12-06 (PR #516 review): the members keep their state in a holder reached through `this`, as Node reads
  `this._writableState`, on a chain as deep as Node's (`writable` two prototypes up, stdin's `readable` three); the holder is one
  enumerable own symbol, one per member as Node's two states (`Symbol(rifty.writableState)` on stdout/stderr,
  `Symbol(rifty.readableState)` on stdin); a receiver that reaches a core state (a core stream of the program's below the object)
  gets Node's accessor. Reason: receivers that inherit from stdout (`Object.create`, a
  Proxy, a clone) read and set the object's state in Node, and lost writes or finished early here. Rows: every receiver shape × each
  object, set and delete at each depth, a core stream below it, each object as another's receiver, live Node (`isolate-host/tests/fixtures/stream-core/stdio-receivers.cjs`). The stdin loss above
  is 25 cells, not 20: five are main's `cb null` beside Node's `cb undefined`, one outcome. Owner and kill condition of this exception:
  `runtime-js/process-stdin-no-input-never-ends` (stdin the core's own stream; stdout/stderr's part ended 2026-12-07).

## The mutation table (the gate)

Every row has a mutant of today's code that turns it red on every host where that code serves the row; an
unkilled mutant stays only behind a declared ceiling, with its owner. The rule for a new or changed row
(8c's author included): a row no mutant kills is strengthened or deleted, and its consumer moves to
§Not rows here with the reason. In-process, the rows that run there have mutants; the mutants of the
programs skipped in-process run on the other three hosts. `mutants.json` is the table: every swap as data
(`file`, `find`, `replace`) and every run — host, mutants, programs, and the keys of `rowsOf` that went red;
`note` says where a run's red key is generic. `run.mjs` applies, runs and restores. Use a worktree of its
own (the swapped product files must be clean), with `pnpm install --frozen-lockfile` done:

```sh
node docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/run.mjs check      # the swaps still apply
node docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/run.mjs list workbench
node docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/run.mjs run 107    # one run of the table
node docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/run.mjs table
```

`run` is red by name only when each program's test failed and every recorded key is among its changed
lines; a run recorded as `runFails` left no outcome and counts any failure of its test. It restores the
files on failure, time-out and interruption, stops only the processes it started, and gives each browser
run its own free ports. Once 8c removes `packages/io/src/streams` the swaps of that directory no longer apply:
the table dates from this unit. Unit 8c-i: the isolate's bundle does not hold that directory, so its 10 isolate runs are gone (what reds a
core change there: `isolate-host/tests/stream-core.test.ts` and 8a's differential); 4 runs of `g-duplex-from-writable` are added (145–148, 4
of 4 killed 2026-12-01). 4 swaps do not apply to the tree (`run.mjs check`), as before this unit.

77 of the 154 runs were re-run through the script on 2026-11-30, on the branch with main merged (after
#485 and #510), every recorded key red: runs 1–61 (in-process and isolate), Workbench 68, 73, 88, 91, 95,
97, 99, 102, 107, SDK 114, 136, 142, 143, 147, 150, 154. Runs 29, 31 and 33 (in-process `g-worker-stdio`)
had their keys recorded again in that pass: the campaign's were taken before #502 changed the drain cap of
physical-worker cases. The other 77 (the remaining Workbench and SDK runs) keep the keys of the campaign logs
of 2026-11-30 (product code of `d57f31f18` with main merged before #485).

Pairs left out because the mutant cannot change that program's outcome on that host (PR #496's body):
`stdio-writer-gains-end` on `g-process-stdio` in-process; `core-finished-strict` on `g-http-upgrade`
(rifty's upgrade sockets carry `_readableState`); `core-is-disturbed-false` and `core-finished-ignores-error`
on `g-web-streams` in-process (the run ends at the `finished(webReadable)` throw); `g-child-stdio` in the
SDK's combined run 113.
