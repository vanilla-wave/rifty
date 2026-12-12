# ADR 0557: Run guest code in a disposable child process holding a rifty V8 isolate (isolated-vm)

Status: Accepted
Date: 2026-11

> TL;DR: New package `@riftydev/isolate-host` exports `runCode(code, options?)`; each call spawns a clean-env child Node process that runs the whole rifty runtime inside one isolated-vm V8 isolate and is killed afterwards.

## Context

Mission widening (`AGENTS.md` Scope), narrow (goal `isolate-host-run-code`, closed 2026-11-18; manager decision
2026-11-18 — the user saw the recommendation 2026-11-17, raised no objection
and said to start 2026-11-18): a Node host executes a rifty guest in a V8 isolate.
Overturns, for this host only, `docs/research/open-webcontainers-alternative-2026-06.md`
§Explicitly out of scope "remote/cloud execution + the agent-backend market":
rifty now ships a server-side host. Orchestration, pods, hypervisor and deploy
stay outside rifty. Browser runtime, its trust model and ADRs are unchanged.

Probes (2026-11-18, macOS arm64, Node v24.16.0, isolated-vm 6.2.0/7.0.2): in-process
isolated-vm cannot keep the host healthy — `new Array(2**28).fill(0)` under
`memoryLimit: 64` grows host RSS to ~1.26 GB, fires `onCatastrophicError`, the
eval never settles and `process.exit` hangs; README: after it "resources … are
totally unrecoverable". Async `eval` keeps the main thread free; `evalSync`
blocks it.

## Decision

1. Public API (`src/index.ts` only): `runCode(code: string, options?: {
   timeoutMs, memoryLimitMb, maxOutputBytes }) → Promise<{ stdout, stderr,
   exitCode: number | null, termination?: 'timeout' | 'memory', truncated?:
   true }>`. Contract: observable result = `node -e <code>` on the same Node,
   minus declared ceilings. Killed run → `exitCode: null` (Node
   `spawnSync().status` for a killed child; rifty `AgentCommandResult`);
   stderr is guest bytes only. The consumer reacts to every memory path the
   same way, so they share one reason. Output past `maxOutputBytes`
   (stdout+stderr) is dropped, run continues, `truncated: true`. Every call
   settles within `timeoutMs` + 1000 ms. A child that exits without a result
   (crash, external SIGKILL, cgroup OOM-killer) rejects the call at once with
   an error naming the code/signal — an unknown failure, not a guest result.
2. Process boundary per call (manager decision A, 2026-11-18): the package
   spawns `process.execPath --no-node-snapshot <dist/child.js>` with `env: {}`,
   code sent over a pipe (never argv). The consumer process loads no native addon
   and needs no flag — replaces the requirements' "flag in every host launch
   path". Deviation from the requirements' "one Node process holds all agents
   and isolates": agents stay in the consumer process, isolates move to
   children; reason: the OOM probe + isolated-vm README ("keep instances of
   isolated-vm in a different nodejs process").
3. Kills, SIGKILL by the parent: wall-clock deadline from call start →
   `timeout`; isolate heap limit (isolate disposed), `onCatastrophicError`,
   or child RSS (self-sampled every 25 ms) over 256 MiB + 3 × `memoryLimitMb`
   (README: a hostile guest may use 2–3× the limit) → `memory`. The RSS
   watchdog is sampled: one backing-store doubling can overshoot it (measured
   peak 661–808 MiB at a 448 MiB ceiling; without it the same guest reached
   ~1.26 GB). One public
   memory knob; the RSS ceiling is derived.
4. Isolate content: one esbuild IIFE (`dist/guest.js`) = bare-V8 Web shim +
   rifty runtime-js/vfs/io from source + guest entry running the existing
   node-eval lifecycle (`runNodeEntry({kind:'eval'})` → `awaitDrain` →
   natural exit). Owner of FS in the same realm (MemoryFs, no SAB).
5. Shim (`src/guest/`, injected before every runtime module), sized by the
   scenario corpus: UTF-8 TextEncoder/TextDecoder (WHATWG decode, other labels
   loud), atob/btoa, DOMException, queueMicrotask (throws → rifty's uncaught
   path), timers via host callbacks (expiry runs `Timeout._onTimeout`),
   `performance.now`/`timeOrigin`, `crypto.getRandomValues`/`randomUUID`.
   Closed ceiling list, each a `NotImplementedError('isolate-host.<api>')`
   installed after the runtime loaded (its load-time feature detection still
   sees them absent): URL, URLSearchParams, structuredClone, Readable/
   Writable/TransformStream, TextDecoder/TextEncoderStream, Compression/
   DecompressionStream, AbortController, AbortSignal, EventTarget, Event,
   CustomEvent, Blob, File, fetch (rejects), Request, Response, Headers,
   FormData, WebSocket, MessageChannel, MessagePort, BroadcastChannel, the
   web-stream reader/controller/strategy classes, CloseEvent, MessageEvent,
   URLPattern, Crypto, CryptoKey, SubtleCrypto, Navigator + `navigator.*`,
   Performance/PerformanceEntry/Mark/Measure/Observer/ObserverEntryList/
   ResourceTiming, `performance.nodeTiming`, `crypto.subtle`, `performance.mark`/`measure`/`getEntries*`/`clear*`/
   `eventLoopUtilization`/`timerify`. The requirements' shim list (URL,
   structuredClone, streams, AbortController, EventTarget) is a ceiling here
   by manager decision, owned by the successor (`docs/ROADMAP.md` M14 B).
   Global `console` = `require('console')` (util.format over process stdio);
   fd 1/2 bytes reach the host through the no-spec process's default output
   sink (`setDefaultProcessOutputSink`), never via `console`. ESM syntax in
   `-e` (Node's detect-module SyntaxErrors) → `NotImplementedError(
   'isolate-host.node-eval-esm')`; `import()` in any form ends the run where
   the host sees the request: guest stderr `Error: Not implemented:
   isolate-host.dynamic-import (…)`, exit 1 — a guest may never observe the
   rejection, so a `.catch` fallback cannot keep the run alive (the honest
   price; ordering machinery removed, REV-7). `node -e`'s builtin-module globals are
   lazy getters over the rifty loader (Node v24.16.0 list); a test asserts the
   guest has every global name live `node -e` defines.
   `zlib`, `child_process`, `worker_threads` register as loud modules naming
   themselves (rifty builds them on CompressionStream / Workers).
6. Egress: `fetch`/`WebSocket` loud (5); `node:http`, `https`, `net` register
   as loud modules (`NotImplementedError` at require); `tls`/`dgram`/`http2`
   keep rifty's loud stubs. No host callback exposes network or host FS. The
   bridge is copying `ivm.Callback`s on a frozen, guest-reachable
   `__riftyIsolateHost`: the shim captures it in a closure and deletes the
   global before guest code, so no guest can call the host (`done` would bypass
   the process lifecycle); its arguments are still validated in the child
   (`src/child/bridge.ts`) with guest-safe `TypeError`s. What the run does
   after guest code — the fatal write, the natural exit — uses the host bridge
   and the captured `process.exit`. The guest realm is the guest's, so no
   lookup there is authority, and the guest bundle's own tail runs there too.
   It keeps the few captures that hold measured cases — `onSettled` (captured
   `then`, an own `constructor: undefined` so the species takes the default),
   captured `Map` members for its timer table, the captured `Promise` in
   `queueMicrotask`, `writeHost` beside `process.stderr.write`, the captured
   `process.exit` — renders a fatal error with the runtime's own
   `formatThrown`, and hands the status over as ONE PRIMITIVE (resolving with
   a number does no `then` lookup). No more than that, because the host's
   promises do not rest on the guest realm: the CHILD
   validates the primitive in its own realm (a non-integer or out-of-range
   status, a rejected tail or a throw is exit 1) and the consumer bounds the
   call, so whatever runs in the isolate, `runCode` resolves within
   `timeoutMs` + 1000 ms and nothing reaches the host (I3, I4). The host
   writes no stderr text of its own (§1) except two declared diagnostics a
   guest cannot render itself: the `import()` gap line (the child sees the
   request; the guest may never see the rejection) and the uncopyable
   rejection reason. Node's exact status and text need rifty's runtime intact,
   and the runtime shares the guest's realm without primordials: a guest that
   replaces intrinsics it uses, or forges its exit signal, can change its own
   status and text either way, exit 0 for a Node failure included — an open
   class, compat ⚠️, owned by the runtime backlog. No Node IPC: the request goes as one JSON line on the child's
   stdin (kept open; its end tells the child the consumer died → self-kill),
   results come back as length-framed binary frames on fd 3 that the
   consumer parses itself (`src/protocol.ts`). A header announcing more than
   its kind may legally carry now (output ≤ 2 + remaining cap, exit 1,
   memory 0, error ≤ 4 KiB) is refused before its payload is buffered; each
   complete frame is judged against the protocol state (fd 1|2, flags 0|1,
   output only with new non-empty bytes or the one truncation flip — truncation
   rides output frames only, the terminal kinds carry exactly their code or
   nothing). A
   violation kills the child and rejects `isolate-host child protocol
   violation: …` (a child after an isolate escape is hostile). The consumer
   thus buffers at most one legal frame and keeps at most the cap of output,
   copied into one buffer per fd. Frames are handled as they are parsed, so a
   terminal frame settles the run and every later byte — in its chunk or after
   it — is ignored; a channel closed with no result settles as its own error,
   not at the deadline. With buffer doubling and the frame copy a
   cap-sized frame costs ~2× cap held and a few × cap transient RSS.
7. Dependency: `isolated-vm@7.0.2` exact (ships prebuilds linux-x64/arm64,
   darwin-arm64, win32-x64; engines node ≥24; maintenance mode). 7 over the
   consumer's 6.2.0: the addon now loads only in rifty's child, so the
   consumer's pin does not constrain it, and 7 adds `onUnhandledRejection`,
   which the guest's rejection path needs. Allowed in
   `pnpm-workspace.yaml` `allowBuilds`. Only child code imports it; no ivm
   object ever enters the isolate.

Safety promise: the seam properties the tests prove (guest code in the
isolate sees no host globals/env/Node primitive or isolated-vm handle, no
network; limits end the child, not the host). Not protected: an isolate
escape (V8 bug, isolated-vm glue bug) gives code execution as the child's
uid — it can read the parent's `/proc/<ppid>/environ`, the filesystem and the
network. The empty child env only stops leaks through a rifty bug. The
consumer must put the child behind its own boundary (separate uid, sandbox or
container, RSS cgroup); a parent holding secrets in the same uid/pod is
exposed to an escape — `docs/public/trust-model.md` §Isolate host.

Rejected: in-process isolated-vm (catastrophic OOM, above); rifty in a plain
child realm or `worker_threads` (indirect-eval `import('node:child_process')`
resolves real Node; isolate rejects `Not supported`); `node:vm`, workerd,
quickjs-emscripten (requirements §Тупики); option B, in-process with a weaker
memory invariant — pending the user, not built.

## Not the user's words

Manager decisions by delegation (2026-11-18), on which the user has not spoken: option A (a child process per call) over B (in-process, weaker memory promise); the killed-run shape `exitCode: null` + `termination`, not checked against the consumer's own type; the requirements' Web API list (`URL`, `structuredClone`, web streams, `AbortController`, `Event`…) as loud ceilings (§5), not shimmed; and the post-guest boundary at the child (§Corrections).

- 2026-11-22 — the user handed the killed-run shape question to the manager; the manager confirmed `exitCode: null` + `termination` (Node's `child_process` reports `code: null` + a signal; an invented exit code would misstate the result). Reversible until publication. The sandbox `exec` (ADR-0568) returns the same shape for the same outcomes.
- 2026-11-24 — manager decision, reversible: while the guest has no ES module loader (it needs `URL`, a ceiling), its `require` is Node 24's with `--no-require-module` — `process.features.require_module` `false`, no `module-sync` condition, no ESM detection for `require`, `ERR_REQUIRE_ESM` for an ES module — a declared deviation from Node's default; before, it claimed `require(esm)` and leaked `TypeError: URLConstructor is not a constructor`. One host fact in runtime-js, "no ES module loader" with the host's gap (`declareNoEsmLoader`), undeclared by default: browser hosts unchanged; every ES module load by a relative or package specifier, and the file entry, throws the gap (`import()` from a file rejects with `isolate-host.esm`; by `file:` URL the missing `URL` leaks first, `backlog/runtime-js/isolate-web-globals-captured-at-load`; from `-e` the isolate's `isolate-host.dynamic-import` ends the run). Leaves with an isolate ESM loader. `ERR_REQUIRE_ESM` has Node's text and `NodeError` shape; `process.features.require_module` is Node's getter; a typeless `.js` is detected only for `import`/entry; the guest's own ESM-entry check is gone (`executeEsm` throws the gap). The web globals the guest installs after the runtime loads (`URL` and others) stay a separate class, `backlog/runtime-js/isolate-web-globals-captured-at-load`. PR #440; parity `require-esm.test.ts`.
- 2026-11-24 — manager decision, amends §5: `Navigator` and `navigator.*` leave the closed ceiling list. The guest gets Node 24's `navigator`/`Navigator` shape with its own identity (`userAgent` from `process.version`, `platform` by Node's rule over `process.platform`/`arch`, `hardwareConcurrency` 1 = `os.availableParallelism()`, `language`/`languages` from its `Intl` default locale), never host values; `navigator.locks` stays a named gap (`isolate-host.navigator.locks`). Reason: core-js reads `navigator.userAgent` at load, Node 24 has it. Reversible. The other ceilings stand. PR #436.
- 2026-11-25 — amends §5 (goal `isolate-guest-web-api`, the user's «ок» to the narrowed goal): `Blob` and `File` leave the closed ceiling list; they are Node v24.16.0's own classes over a JS byte store, `buffer.Blob`/`buffer.File` the same objects (ADR-0578). `Blob.prototype.stream` stays the `ReadableStream` gap.

## Consequences

- Each call pays a process spawn + isolate + runtime-bundle load; measured,
  not promised (README).
- A second host topology to keep green: unit lane runs real children with the
  native addon on Linux CI.
- Guest identity ceilings stay rifty's (`process.version`, `os.platform()`,
  `process.cwd()`, empty `process.env`); compat lists them.
- Successors (directions, not scoped): host file ops on a live sandbox,
  `exec node <path>`, FS snapshot, template, process pool.

## Corrections

- 2026-11-18 — §6: the status crossed as `{code, diagnosed}`; a guest `Object.prototype.then` rewrote it (resolution looks up `then` on objects). Now one integer, and an unusable status is exit 1 with no child-written stderr line (that line broke §1 "stderr is guest bytes only"); `diagnosed` removed with it.
- 2026-11-18 — §6: the tail's native `await`s let a guest `Promise.prototype.constructor`/`then` skip the drain (a timer throw read clean 0); now captured-`then` chaining. The earlier claim "only N named routes read clean" is dropped: rifty's runtime, not the host, decides the status in a shared realm, so the class is open (manager decision 2026-11-18, §Not the user's words: the boundary is the child, not the guest realm; self-poisoning that changes the guest's own result is a declared fidelity gap, not fixed vector by vector).
- 2026-11-18 — §6: verify @ 937595c70 hooked host-owned lookups by frame name (the captured `then`'s species read, `TextEncoder.prototype.encode` in `writeHost`, `Map.prototype.get` in `fireTimer`, the live `Promise` in `queueMicrotask`); they were captured before the manager bounded the class at the child, and stay because each holds a measured case (mutants killed) — not as a policy: under that bound no further in-realm vector is chased. The fatal fallback wrote host text for ordinary non-Error throws (`throw 'oops'`) — now the runtime's `formatThrown`, no fallback line.
- 2026-11-18 — §6, cross-review 3 (REV-7): captures that served only the guest's own result went — the `writeDiagnostic` render cascade (one `formatThrown`, nothing written if it throws), the index loops and captured `includes` in `esmGapOf`, the captured `Promise` in `run`, the spread capture in `Timeout`, the child's dead `early` timer buffer, the `onFrame` bool (the consumer's `end` is idempotent).
- 2026-11-18 — §4–§6: the guest bundle, the bridge argument validation and `exitStatus` moved to `@riftydev/isolate-guest` (ADR-0558); the child builds on that export and ships its bundle byte for byte. Behavior unchanged, except that a throwing timer-fire delivery would now end that timer instead of throwing in the child's event loop.
- 2026-11-19 — superseded in part by ADR-0563 (goal `isolate-host-worker-pool`): §2 (a child process per call) and the kill shape of §3 give way to a pool of long-lived workers hosting 4 isolates each; §1's "a child that exits without a result rejects the call at once" becomes "its calls rerun once, then reject `ERR_ISOLATE_HOST_WORKER_LOST`"; §1's one shared memory reason and §3's "RSS over the ceiling → `memory`" give way to `memory` on the call's own isolate signal or on an RSS crossing of the solo worker it reruns on alone (a crossing on a shared worker is a lost worker), with the ceiling 256 MiB + 3 × the largest sum over a worker's concurrent calls since it last went busy (ADR-0563 §7); §6's closed-channel outcome is a lost worker too; the Safety promise's escape reach widens to every guest the worker hosts. §1's API and settle bound, §4–§7 stand.

- 2026-11-19 — §1: runCode gains the optional per-call allowSharedArrayBuffer boolean (ADR-0566).
- 2026-11-22 — §5: guest fd 1/2 bytes written after the process's terminal are dropped at the default output sink — an `exit()` at once, a fatal only once the drain's tick completes it (so a microtask queued behind a `queueMicrotask` throw still prints), never the natural exit (the output of the first microtask hop its `'exit'` listeners queue is kept, as in Node, a status change there is lost; later hops: `backlog/distribution/isolate-host-natural-exit-listener-queued-work`): work the realm already queued still runs (V8 microtasks, due timers), Node prints nothing (PR #416; `backlog/runtime-js/node-eval-work-queued-at-exit-runs`).
- 2026-11-24 — §6, manager decision (not the user's words, reversible): `node:http`, `https`, `net` no longer throw at require. They load with Node v24.16.0's export lists and member kinds; a member that needs the network throws `NotImplementedError('isolate-host.<module>.<member>')` when called or constructed, a member that does not is real (data tables, header validation, `isIP*`, `Agent` without its socket pool, `globalAgent`, `setGlobalProxyFromEnv` with no proxy in its env) — except the constructors of HTTP messages, servers and sockets (`http.IncomingMessage`/`OutgoingMessage`/`ServerResponse`/`Server`, `https.Server`, `net.Server`/`Socket`) and `net.BlockList`/`SocketAddress`: loud with their own reason though they open nothing (manager decision 2026-11-24; real HTTP messages without a connection hinge on Web APIs in the isolate, the user's call). Reason: Node loads them without network, so a program that loads one and never connects (pptxgenjs `import('node:https')` on every write) failed only here. Same rule as ADR-0464 for `tls`/`dgram`/`http2`. No network path added: no host callback changed, `egress.test.ts` unchanged. Built on the first `require`, once per realm; Node's data tables and IP grammar come from `@riftydev/net/node-data` (one copy, no transport in the guest bundle). Parity `packages/isolate-host/tests/egress-modules.test.ts`, `library-pptxgenjs.test.ts`. Extended the same day to `node:zlib`, `child_process`, `worker_threads` (same decision, same mechanism): no builtin module rifty registers throws at load any more (names it does not register stay `MODULE_NOT_FOUND`, `backlog/runtime-js/process-module-loader-surface`); real: `zlib.constants`/`codes` and the legacy constants, `worker_threads`' main-thread identity (`isMainThread`, `threadId`, `parentPort`, `workerData`, `resourceLimits`, `SHARE_ENV`, …) and `set`/`getEnvironmentData`; loud `isolate-host.<module>.<member>`: every compression, decompression and `crc32` member and zlib class (no engine here; engine choice is the user's), every `child_process` member and `ChildProcess`, `Worker`, transfer marks, `postMessageToThread`, `locks.request`/`query` (and the `util.promisify` forms of `exec`/`execFile`, which reject; `postMessageToThread` and `locks.request`/`query` need no worker or host capability: loud by manager decision — Node settles `postMessageToThread` through `Atomics.waitAsync`, a timing not approximated, and Web Locks are one capability with `navigator.locks`; `new ChildProcess()` starts nothing in Node but is loud by #435's rule for whole-machinery constructors); the port members `receiveMessageOnPort`/`moveMessagePortToContext` give Node's argument error (no port exists in the guest). The guest reuses runtime-js's `zlib.constants`, now Node-shaped on every host; rifty's `Readable` skipping Node's legacy `Stream` (every host) is declared, `backlog/runtime-js/stream-classes-skip-legacy-stream`. No process, worker or host callback added. PR #438; parity `ceiling-modules.test.ts`, `library-exceljs.test.ts`.
- 2026-11-29 — §5, §6: a natural exit is Node's `EmitProcessExitInternal` + callback-scope drain: `'exit'` behind `_exiting` (runtime `beginNodeProcessNaturalExit`), then what the listeners queued and their rejections, then the status (`exitCode ?? 0`; a fatal there `exitCode ?? 1`, the eval's `[eval]` decoration kept). Was: the natural exit took its terminal at the `'exit'` emission and the worker read `run`'s promise result, which isolated-vm posts from inside the microtask checkpoint, before that task's rejection reports — a rejection in an `'exit'` listener read exit 0, and a delivery after the status was dropped. Now `run` resolves `NATURAL_EXIT` and the worker asks guest `status` with a plain `apply` (its result follows the task's rejection reports, both on the worker's one task queue) until no rejection was delivered between two asks; `rejection` runs during the natural exit until a terminal, `fire` not. Still one primitive judged in the worker (`NATURAL_EXIT` a string). The output sink drops after any terminal — the 2026-11-22 line's natural-exit allowance went with the early terminal. Corpus `reject-in-exit-listener*`, `exit-listener-*-natural` (both lanes), sandbox row "a natural exit's 'exit' listeners".
- 2026-11-29 — the same line, PR #486 review round 1: with the status read after the natural exit's microtasks, work Node never queues there decided it — `process.nextTick` now queues nothing once the process is exiting (Node's `_exiting` check, after its `ERR_INVALID_ARG_TYPE` for a non-function; every host, parity `process/eval-exit-lifecycle`), and `@riftydev/io`'s `Readable` runs none of its deferred steps once `process._exiting` (now Node's own accessor) is set — Node defers them on `nextTick`; deferring them on rifty's starved promises behind an endless source (rifty's iterator consumes in flowing mode: parity `events/internal-removal-name` ran out of heap), so they stay microtasks (`backlog/runtime-js/readable-steps-on-microtasks`); an exit signal thrown from such a microtask is no guest error. Class-kill sweep (`fault-classes.md`): "settle only once a later host task saw nothing new" exists twice — `awaitDrain`'s `idleConfirmed` (ADR-0445 rule 7, the realm's own rejection events behind a host timer) and this `status` loop (isolated-vm's report tasks, which a host timer is not ordered against: 6 of 200 deliveries arrived after the drain's tick). Separate authorities, no third copy. Faults during the loop: `tests/natural-exit-faults.test.ts` (deadline, abort, a worker lost twice).
- 2026-11-29 — the same line, review round 2: rifty's own "the process is ending" state and Node's guest-visible `process._exiting` are two slots — `exit()` and the fatal handler claim `_exiting` through the property (and emit `'exit'` only while it was false), a natural exit sets it and emits unconditionally, `nextTick` and `Readable`'s tick steps read it; the setImmediate driver, fs completions and the status read rifty's. The guest ends its process with `terminateNodeProcess(process, 0 | 1)` — never `exit()`, which re-emits `'exit'` once a guest cleared the flag. `Readable` skips only the steps Node puts on a tick; a push's flow and the iterator's start run. Carrier: a generated differential (`tests/exit-differential-cells.ts`, `exit-differential.test.ts`; measured against `main`: `backlog/distribution/reference/isolate-host-exit-differential.md` — 140 cells, 0 where `main` equals Node and head does not, 18 fixed, 44 declared). `completeSubmittedIo` runs where it ran (before each `'exit'` emission and at the terminal); at a natural exit the terminal's run is now after the listeners' drain, not right after `'exit'`.
- 2026-11-29 — the same line, review round 3: where Node v24.16.0 touches `_exiting` (read in the binary's own sources), and the rifty line that mirrors each; every other end-of-process decision reads rifty's own state (`NodeProcessExit.exiting`): the `'exit'` emission of a natural exit, the status, the setImmediate driver, fs completion.

  | Node | how | rifty |
  |---|---|---|
  | `internal/bootstrap/node` `_exiting` | accessor over `fields[kExiting]`, enumerable, setter `value ? 1 : 0` | `attachNodeProcessExit`: accessor over `NodeProcessExit.nodeExiting` |
  | `src/api/hooks.cc` `EmitProcessExitInternal` (natural exit) | sets the field directly; emits `'exit'` | `beginNatural` (`exitNodeProcessNaturally`, the isolate's `beginNodeProcessNaturalExit`): sets the field, emits unless rifty's own end began — every host's natural exit, never `exit()` |
  | `internal/process/per_thread` `exit()` | `if (!process._exiting) { process._exiting = true; emit }` through the property | `NodeProcessExit.exit` → `#claimNodeExiting` |
  | `internal/process/execution` fatal handler | the same, inside `try {} catch {}` | `beginFatal` |
  | `internal/process/task_queues` `nextTick` | `if (process._exiting) return` through the property | `nextTick` → `isActiveProcessNodeExiting`; io `Readable`'s tick steps → `nodeTickRefused` |
  | `internal/main/worker_thread`, `internal/worker/io`, `internal/assert/calltracker` | through the property | not mirrored: rifty's worker threads end through `exitNodeProcessNaturally` |

  The pool is joined before and after a natural exit's `'exit'` (where `exit()` joins it), not when the status is read: an fs call queued after the listeners does not complete, as in Node. A throw no terminal took ends with Node's fatal status, `exitCode ?? 1` as the fatal's `'exit'` listeners left it (`readNodeProcessFatalExitCode`), not always 1. Guard: the differential widened to `_exiting` deleted / read-only / getter / setter at top level and in a listener, fs calls direct / queued / after `await` with the files a sandbox keeps, pins exact per cell (452 compared of 456 — a re-entrant `exit()` that recurses in Node too is not; = Node: `main` 266, round-2 head 248 with a per-sink blocker in 124 cells, this head 350 and 0), plus `exitingFlagCases` on the COI Workbench and the no-COI SDK.
- 2026-11-29 — the same line, review round 4: the `_exiting` reads the round-3 table maps read the property as Node does, with no intrinsic a guest can replace (`p !== null && !!p._exiting`; the lifecycle slot and the active process read directly, the uint8 coercion and io's `process` lookup on captured primordials; still replaceable on these paths: the emitter — the line said `completeSubmittedIo`'s iteration, the exit signal's `Object.assign` and `coerceExitCode`'s `Number.isInteger` too, «as on `main`»: the same calls, but worse outcomes there (a crash read as 0; round 5), and since round 5 they are captured) — a `Reflect.get` or `Boolean` replaced around `nextTick` decided whether the tick queued. A fatal snapshot keeps «its listeners left `exitCode` unset» (status 1) apart from «no fatal» (`null`). Guard: the differential adds 11 intrinsics replaced around `nextTick` / `queueMicrotask` / `exit()` (top level and in a listener) and a fatal listener's `exitCode` changed again by a microtask — 632 cells (316 programs × 2 lanes; the 42 `readOnlyExit/*` are one TypeError): `main` 364 = Node, round-4 head 499 with 29 per-sink blockers, this head 512 and 0.
- 2026-11-30 — the same line, review round 5, the class closed where it is made: a status read after the microtasks is Node's only if nothing but promise jobs runs after `'exit'`. (A) Work that in Node is a tick, a pool completion or another loop completion is deferred through one helper, `packages/io/src/deferral.ts` (`deferTick` / `deferPool` / `deferTask`): a tick is refused by the guest's `_exiting`, as Node's `nextTick`; a completion by rifty's own process end, whose loop has stopped. Refused when scheduled; until then each is the microtask it was (order is the user's decision of 2026-11-29, untouched). Sites and kinds: `tools/checks/deferral-sites.mjs`; `check:deferrals` refuses a new raw one. A `Readable` once exiting does what Node's `addChunk`, `onEofChunk` and iterator do with no tick (`once-exiting.ts`). V8's own platform tasks — async WebAssembly — are no microtask of ours and isolated-vm runs them between two `status` calls, so the loop cannot tell them apart: one begun before the exit is held to its settle (ADR-0529's hold), so none is pending at a natural exit, and one begun once the process is ending never settles — in the isolate guest only (`installWebAssemblyHold`'s `ended`): a shared realm runs rifty's own WebAssembly and digests after a command's `exit()` (refusing them there hung the no-COI command: node-file row `next-tick-exit-in-tick`); there is nothing for the loop to know. (B) `beginFatal` writes status 1 before anything that can throw, its snapshot is the status whatever ends the process after (`fatalStatus`), and a throw inside the uncaught path is no claim: the run fails. A throw out of a natural exit's `'exit'` is Node's uncaught exception. (C) The exit signal, the exit code's coercion, the pool join and the `nextTick` argument error are built from captured primordials (`internal/primordial-error.ts`, `process-exit-code.ts`); the fatal report's text is not.
- 2026-11-30 — the same line, review round 6: one placement rule for the gate — what Node does inside the call (argument checks, option getters, a synchronous answer) runs as it did; only the continuation meets the gate, of the kind Node's source gives that path. `deferX` takes the continuation and nothing else, `admitX` gates one already deferred; the sites are data (`tools/checks/deferral-sites.mjs`), `check:deferrals` claims every gate call for one, and the exit differential's `site` family runs each with its argument classes (a site without cells or a reason is red). Which tasks the status loop may hand the isolate: `status` and `rejection` only, no other `apply`. Guest code then runs beside one from a V8 platform task — three known (async WebAssembly, `Atomics.waitAsync`, `FinalizationRegistry`), each gated in the guest by rifty's own end — and from isolated-vm's own copy of a rejection's reason (`message`, `stack` read with a `[[Get]]`, so a Proxy trap; declared, `isolate-host-rejection-reason-copy`). The list is what was found, not proven complete. Streams: a generated state × action family replaces the five shapes; a `Readable` follows Node's `kSync`. A fatal's status is the first's, read after its report (`afterReport`). The worker runs with `--no-minor-gc-task`: V8's posted young GC ran between V8's task and isolated-vm's epilogue and took the weak record of a rejection (`isolate-host-unhandled-rejection-lost-to-gc`). Kept by the manager's decision (round 7 review). Evidence: 0 of 13 725 runs with the line, 14 of 14 725 without it on the same build (p ≈ 0.0002; 3 of 9 000 in the plain cells; the file lane only, `[e]` not measured). Cost: six workloads × 10 paired processes (9 cells: 6 alone, 3 at eight concurrent), medians within 1.7 %, smallest uncorrected p 0.070 (sheet p95) and 0.086 (empty, 8 at once), worker peak RSS equal in the cells that had a figure (the sheet-like cell at eight concurrent had none: its worker had retired), smallest `memoryLimitMb` equal on and off. Not measured: the template / pdf workload, the `limits` / `sandbox-faults` rows. Node's documentation cautions that changing V8 flags after the VM has started may result in unpredictable behaviour, including crashes and data loss, or may do nothing; here it runs in the worker before its first isolate, and a V8 that does not know the flag ignores it. Counts: `backlog/distribution/reference/isolate-host-exit-differential.md`.
- 2026-12-06 — §3's «peak 661–808 MiB at a 448 MiB ceiling» was read by sampling `ps` and missed the peak; by VmHWM (linux-x64) 886–962 MiB. Current S: README §API, ADR-0563 Corrections 2026-12-06.
- 2026-12-07 — withdraws the 2026-11-24 `--no-require-module` entry (§Not the user's words): the guest has Node's `URL` (ADR-0590) and runs ES module files as `node <path>` of Node v24.16.0 — `.mjs`, `"type": "module"`, typeless ESM `.js`, `import()`, top-level await, `require(esm)` as Node 24's default (`process.features.require_module` `true`, `module-sync`, syntax detection for `require`). `declareNoEsmLoader` and `isolate-host.esm` are gone; `-e` ES modules stay `isolate-host.node-eval-esm` / `isolate-host.dynamic-import`. A never-settling top-level await ends at `timeoutMs` (`termination: 'timeout'`; Node exits 13), `backlog/runtime-js/esm-unsettled-top-level-await`. Parity `esm-files.test.ts`, `require-esm.test.ts`, `library-esm.test.ts`.
- 2026-12-09 — From a limit of 128 MiB the worker sizes each isolate's young generation as Node does (`--min/max-semi-space-size` 16; `child/main.ts` `youngRoom`) and keeps isolated-vm's heap size by `--max-heap-size`, read once per limit from a probe isolate. The floors (10 / 13) and the ArrayBuffer cap are unchanged; what a limit admits is not: V8 reaches its smaller old-generation limit before isolated-vm's check, which acts at a full GC, so from 128 whether a program over its limit completes moves by shape, both ways (128: 200 MiB live in 64 KiB arrays 15 of 40, before 0; 32 KiB strings: 3 900 at 128 — about 122 MiB of strings plus the runtime's ~10, over the limit — completed 39 of 40 on `main`, 0 of 40 now; 3 600 40 of 40 on both; 256: about 259 MiB of 1 MiB arrays, before 250; worker peak 697–1 010 MiB of its 1 792 ceiling, no worker lost; README §API). Below 128 isolated-vm's own sizing: the first cut (a sixth of the heap below 96, 16 MiB semi-spaces carving half the heap at 93) ended programs under their limit — 16: 8 MiB of 1 MiB arrays 40 of 40 → 19; 64: 60 MiB of 64 KiB arrays 40 → 23; 93: 88 MiB 34 → 18 while 92 kept `main`'s, a cliff (cross-review 2026-12-09; 127 and 128 equal). Why: fewer scavenges between a rejection and isolated-vm's epilogue (`isolate-host-unhandled-rejection-lost-to-gc`): allocation after a rejection in its turn keeps the report up to about 8 MiB at the default limit (main: about 1); user-shaped programs lost 428 of 6 426 → 0 of 6 426 at the default, near the floors as before (39–41 of 357). Rejected in the sweep: an inspector pin (closes it, but every promise held and SIGSEGV in 5 of 5 processes beside 1 M live objects), a nested epilogue (reports handled-later rejections), `--single-generation` (no effect in this build). Cost (linux-x64, paired with main `0295d0daa`, load 6–17): about +5–10 ms a call; worker RSS +5 to +32 MiB (4 at once 196 → 227), template runs +13 to +17 MiB a worker; retirements over the 256 MiB line more often in back-to-back heavy runs (80 xlsx: 1 → 2; 20 rounds of 4 `runCode`: 1 → 2–4 new workers), equal at 8 at once. Manager's decision (2026-12-09, reversible, the user may overturn): 16 MiB and the 256 MiB line stay, from a limit of 128 only (after the cross-review; what a limit admits is with the user) — the cost is one more worker renewal (a cold start) per ~25–40 heavy runs; a lost report is a false success and weighs more. Declined alternative, 8 MiB semi-spaces (main / 16 / 8, interleaved in one hold, load 9–17): renewals in 80 xlsx on one worker 1 / 2 / 1, new workers in 20 rounds of 4 `runCode`s 1 / 2–3 / 1, worker RSS at 4 at once 196 / 227 / 210 MiB, room at the default about 1 / 8 / 1.5 MiB, «512 KB after the rejection» lost about 23 / 0 / 12 of 51. Counts: backlog `isolate-host-worker-retires-after-each-template-run`. README §Cost, §Sandbox template.
