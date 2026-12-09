# Trust model

rifty runs JavaScript and WASI guests in browser primitives: Web Workers, SharedArrayBuffer,
Atomics, a virtual filesystem, and a service-worker preview bridge. That makes the runtime
open, self-hostable, and auditable, but it does not make a browser tab equivalent to a VM,
container, Firecracker jail, or gVisor sandbox.

Use rifty for cooperative browser-local execution. Do not run hostile untrusted code expecting
hard containment.

## What the browser boundary provides

- Cross-origin isolation is required so SharedArrayBuffer and Atomics are available for sync IPC.
  It is a capability prerequisite, not a guest-security boundary.
- Web Workers give separate JavaScript realms and a `terminate()` path. They do not provide hard
  CPU accounting, memory quotas, syscalls, namespaces, cgroups, or kernel-enforced process
  isolation.
- Service Worker preview routing and BroadcastChannel/MessagePort bridges are origin-scoped
  browser coordination mechanisms. They are not network sandboxes.

## Current operator controls

The current host controls are cooperative lifecycle controls:

- `sandbox.dispose()` tears down the SDK runtime Worker created by `createSandbox()`.
- Kernel Worker handles expose kill/terminate paths for Worker-backed child processes.
- Runtime reset paths clear runtime-side state where exposed by the host API.

The kernel does not yet enforce host-operator quotas or policy. There is no built-in spawn cap,
spawn queue/throttle, wall-clock watchdog, memory accounting, or fetch/egress policy.

## Current safe claim

rifty can run many Node-compatible and WASI workloads locally in the browser, and its source and
hosting surface can be audited by the host operator. The honest claim is cooperative resource
control over browser-local workers, not hostile-code containment.

If a product needs to execute arbitrary hostile code, put a real containment boundary outside the
browser runtime.

## Isolate host (Node, ADR-0557, ADR-0563, ADR-0591)

`@riftydev/isolate-host` is a server-side host: a Node service calls `runCode(code)` or runs files in a
`createSandbox()` sandbox. Each call
gets a fresh isolated-vm V8 isolate running the rifty runtime. Isolates live in long-lived worker
processes with an empty environment, up to 4 concurrent calls per worker; guests of different
calls share a worker process — except a run given host functions, alone on its worker (ADR-0591 §11).

- **Tested seam properties.** The guest sees no host global, host env, Node primitive or
  isolated-vm handle. It gets no network: `fetch`, `WebSocket` and every network member of
  `node:http`/`https`/`net` (requests, servers, sockets; the modules themselves load) throw
  `NotImplementedError`. Its only way out is a host function the consumer gives a run
  (`hostFunctions`, ADR-0591; below). The time limit, the isolate heap limit, V8 fatal OOM and the
  worker RSS ceiling end the guilty call or its worker, never the consumer process. A guest that
  does not escape changes a neighbour's result only by delay (memory, hangs, floods tested next
  to neighbours); a lost worker's calls that started no host function rerun once, each alone, where any exhaustion of the
  process — guest memory isolated-vm does not count (wasm, resizable buffers, ICU, timers)
  included — is that call's own. rifty's own wasm engines are such memory: `node:zlib`'s (ADR-0573)
  and the guest `URL` parser's (ADR-0590; a huge input ends as Node's answer or `termination:
  'memory'`, an allocation its wasm memory cannot serve ends the call as `'memory'`). The worker's shared resources and their bounds: ADR-0563 §7.
- **Not protected: an isolate escape.** A V8 or isolated-vm bug can give the guest code execution
  as the worker's OS user, in a process that hosts other calls' guests, now and later: their
  code, data and output are reachable. Escaped code can read the consumer's `/proc/<ppid>/environ`,
  the filesystem, and the network. It can call the host functions of the run on its worker (at most
  one such run: it is alone there) with any value the codec admits, up to 64 calls at once. The
  empty worker env only stops a leak through a rifty bug.
- **Not protected: side channels between isolates of one worker** — an open class.
  By default the guest has `SharedArrayBuffer` and `Atomics` (no second thread or memory shared across
  isolates). A caller can set `allowSharedArrayBuffer: false` to withhold shared buffers.
  Atomics retains its native semantics. `performance.now()` resolves to ~3 µs. Use a separate consumer process for each tenant that requires process isolation.
- **Consumer's duty.** Put the workers behind an external boundary: a separate uid, a sandbox or
  container, an RSS cgroup above the pool's bound: at most (calls in flight + 1) workers — a timed-out call still in flight until its isolate stops — each up
  to 256 MiB + H + 3 × (A + R) + Q + S — H the bytes of the sandbox templates it holds, A the largest sum of `memoryLimitMb` of the calls it ran at once in its busy period (for a retired worker: the one in which it retired), R 0 or the limits of the up to 4 calls already on their way to a retired worker, Q the request it is receiving or parsing (a sandbox run's state or a template, its bytes once, and a multiple of its line: measured 4.0–8.9 ×, README §API), S one 25 ms sample of a guest's allocation (README §API, with the measured
  constants and an example). Exception: memory a finished call took past its ceiling within its last 25 ms sample is charged to the next call (the base is clamped to that ceiling: a computable bound, manager decision 2026-11-29, over a window not reached in real time). No secrets may be reachable by that user. Limit the call rate per
  source: a guest can repeat an attack in new calls without bound. `ERR_ISOLATE_HOST_WORKER_LOST`
  can be the call's own doing (a guest that exhausts its worker only at first or only late), and
  each retry reruns its worker's other calls: retry at most once, counted against that source's
  limit. Track Node point releases
  that patch V8. rifty does not orchestrate pods, hypervisors or deploys.
- **Sandbox (`createSandbox`, ADR-0568).** Its files are rifty's in-memory FS: in the consumer's
  memory between operations, restored into each run's fresh isolate, captured after it. The bytes
  a run hands back were made in the guest's realm: the worker checks their type and size before
  framing them, the consumer decodes them with the snapshot codec (ADR-0567) before they become
  the sandbox's state, and any refusal is that run's own `stateRefused` — never a rejection that
  reads as infrastructure. Host file ops resolve model-chosen paths inside the sandbox's own `/`
  and name only sandbox paths in errors (fields and `stack`). Sandboxes share no FS: each run restores its own. `ino`
  values come from the run's own fresh isolate (not kept by the snapshot), so they carry nothing
  from other sandboxes. Not protected: the consumer's memory holds every live sandbox's files and, per
  concurrent run, at most 5 × its state + 16 MiB, and decodes each run's state on its event loop —
  cap the number of sandboxes, `maxFsBytes` and concurrent runs (README §Sandbox).
- **Host functions (`hostFunctions`, ADR-0591).** A consumer gives a run named functions; guest
  code calls them through `require('rifty:host')`. Each is the consumer's own code, in its process
  with its authority, on hostile input: what it does for a guest — the values it accepts, its rate,
  its allow-list — is the consumer's to bound. Values cross as rifty's codec's plain data (README
  §Host functions), encoded in the guest's realm and decoded by the consumer as hostile input: no
  getter or Proxy trap of the guest runs there, and a `call` frame is judged against its run (its
  functions, its next id, 64 calls and 32 MiB encoded in flight, the format) before anything starts.
  Of a function's error only its message and `code` reach the guest. Every end of a run aborts its
  pending functions' `signal`; what they answer later reaches nobody. A run that started one is never
  rerun: its worker's loss rejects `ERR_ISOLATE_HOST_FUNCTION_CALLED` — outcome unknown, the
  function's effects are not rolled back with the run's files. A function awaiting an op on its own
  run's sandbox waits until that run's deadline. Not protected: a value's decoding is the consumer's
  memory and event loop — 32 MiB encoded in flight per run decodes to up to ~0.6 GiB and seconds of
  synchronous work (README §Host functions) — bound concurrent runs with functions accordingly.
- **Custom embedders (`@riftydev/isolate-guest`, ADR-0558).** The same guest in an isolate the
  consumer creates. Its `createHostBridge` validates every guest argument. Its `exhausted` host
  function (ADR-0590) is the guest's report that its URL engine ran out of memory: the embedder ends
  the run (the guest throws, and may run on until stopped). The limits, the kill,
  the process boundary and the escape posture above are then the embedder's to provide, not rifty's.

## Eddy fast-install resolver (mirror-grade)

The opt-in `@riftydev/eddy` fast install (ADR-0182) adds a second, narrower trust surface —
a server-side resolver, not the browser runtime. It is OFF unless an operator sets a resolver
URL via env-config (D-004); standard `npm install` is untouched and is the always-on fallback.

- **What is verified.** The client checks every tarball's bytes against the integrity carried in
  eddy's bundle (catches corruption/transport tampering; non-disableable). This is the same
  `EINTEGRITY` check the standard install runs.
- **What is NOT verified.** The bundle is NOT re-checked against npm's source-of-truth packument —
  doing so would re-introduce the metadata waterfall eddy exists to remove. Fast mode therefore
  trusts the eddy operator **exactly as you already trust a registry mirror / proxy** (the
  ADR-0163 boundary). On rifty.dev, eddy resolves directly against
  `https://registry.npmjs.org` while the browser standard install path uses the same-origin
  `/npm-registry` proxy route (Netlify rewrite, ADR-0528; eddy itself is OFF in the production
  build while its host is down); both are operator-controlled routing choices, not a
  client-side source-of-truth recheck. A dishonest eddy could serve a
  different-but-internally-consistent closure; it cannot serve corrupted bytes (integrity catches
  that), and it cannot make an install silently wrong-and-undetected any more than a malicious
  registry mirror could.
- **Fail-soft.** Unreachable, HTTP error, malformed bundle, integrity mismatch, lockfile-coverage
  gap, or a typed `unsupported` decline → the client warns and runs the standard verifying
  install. A user never gets a wrong or failed install because the fast path was down.
- **Bounded staleness, visible.** Every bundle carries an as-of stamp (resolution timestamp,
  upstream registry, closure hash). `prefer: 'online'` forces a fresh recompute; the resolution
  TTL is operator-configurable (including 0). Staleness is auditable, never hidden.
- **Durable/CDN tier.** rifty.dev stores immutable bundles in Object Storage and serves CDN
  `GET /bundle/<hash>` from that bucket. This is a cache/delivery tier for content-addressed
  bytes, not a second source of truth: the client still verifies bundle integrity and falls back
  on any mismatch or miss.
- **Provenance.** `InstallResult.source` reports whether the eddy path or the standard path ran.

Run your own eddy (npm or Docker) to keep the speedup a property of the open, auditable,
self-hostable stack rather than a closed vendor turbo button.

## Follow-up

Hard resource enforcement is tracked separately in
`docs/backlog/kernel/host-operator-resource-enforcement.md`. Taking it up changes kernel public
behavior and needs its own ADR before implementation.
