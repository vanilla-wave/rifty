# ADR 0591: Give a run the consumer's own functions, called by guest code over the worker wire, at most once

Status: Accepted
Date: 2026-12

> TL;DR: `exec`/`runCode` take `hostFunctions: { name: fn }`; guest code calls `require('rifty:host').name(value)` and gets a promise of the function's result. One plain value each way (rifty's own tagged codec, checked as hostile input on the trusted side), `fn(value, { signal })` in the consumer's process, the signal aborted at every end of the run. A run with functions runs alone on its worker and is never rerun once a function started: its loss rejects `ERR_ISOLATE_HOST_FUNCTION_CALLED`, «outcome unknown».

## Context

Goal `epics/isolate-host-guest-calls-host-functions` (tier robust; Outcome, scenario, I1–I9 are the
user's: `goal.md`, deleted at closure — this ADR's commit holds it). The user's answers В1–В5
(2026-11-29): functions are given to a run as an option (В1's caveat, verbatim: «Как будто мы идем к тому, что хост может и
оркестратором стать, вот тогда понадобится давать разным "образам" разные возможности, но пока как будто
до этого далеко»: one set per run today, none per image); a run that called is not rerun when its
worker is lost; robust; the guest reaches outside only by an explicit call (`fetch`, `https.get`
stay loud); a run is a short request → result task (no host → guest events, no streams). Direct
guest network is declined for good (`docs/adr/README.md` §Declined concepts).

Facts the decision sits on (goal probes, `docs/backlog/distribution/reference/isolate-host-host-function-probes/`,
isolated-vm 7.0.2): isolated-vm's own copy of a guest value runs guest getters and is
structured-clone (Date, Map, cycles); a host rejection through it loses `code`, keeps the host
path in `stack` and leaves the host promise unhandled; `Pool.rerun` reruns a lost call from its
first line, unsaid. The guest and the function live in two processes (ADR-0557 §6, ADR-0563):
every call is a frame worker → consumer and a request back.

Every decision below is the agent's (the goal leaves them to «agent»: its `map.md` §Open questions, deleted with `goal.md`),
none is the user's words.

## Decision

1. **Option.** `hostFunctions` of `exec` (and so `ExecOptions`) and of `runCode`: an object whose
   own enumerable string keys each hold a function, read once at the call into a name → function
   table. Anything else — not an object, `null`, an array, a function, a key holding a non-function —
   rejects `ERR_INVALID_ARG_TYPE` before any guest code runs, from both entries. `{}` gives none.
2. **Guest module.** `require('rifty:host')`: a frozen object with a null prototype whose own
   properties are exactly the given names, each a function. No npm package can take the name (a
   `:`), and it is no Node builtin: not in `builtinModules`, `isBuiltin` false, `node:rifty:host`
   is `ERR_UNKNOWN_BUILTIN_MODULE` (rifty's builtin registry: a name with `:` matches only itself
   and is listed nowhere) — rifty's answer for any unknown `node:` name, `MODULE_NOT_FOUND` where Node
   says `ERR_UNKNOWN_BUILTIN_MODULE` (an existing gap, not this module's). A run given no functions has
   no such module (`MODULE_NOT_FOUND`, as Node). The module resolves as a builtin (`kind: 'builtin'`,
   id `node:rifty:host`): an ES module loader's `import host from 'rifty:host'`, `import { name }`
   and `import()` reach it by the same path, unchanged (PR #664; a file run's ES modules since
   2026-12-07, `runCode` has no `import()` — compat).
   Another name, `constructor`/`__proto__` included, is `undefined`: calling it is V8's
   `TypeError … is not a function`, nothing is called. No global: a module touches no guest
   name and no parity row of `globalThis`.
3. **Signature.** Guest `host.name(value)` → a `%Promise%`; no argument = `undefined`; a second
   argument is refused (a dropped argument would be a silent conversion). Consumer
   `fn(value, { signal })`, `this` undefined, its result awaited (a thenable adopted). One
   argument, not positional: a hostile guest picks the arity, and `(...args, ctx)` would hand the
   consumer's second parameter whatever the guest chose. Several values ride one object.
4. **A refused call** throws at the call, synchronously, before anything leaves the guest:
   `TypeError` `ERR_ISOLATE_HOST_FUNCTION_VALUE` (a value outside 5.) or `RangeError`
   `ERR_ISOLATE_HOST_FUNCTION_LIMIT` (6.). A result the consumer's function returns that cannot cross
   rejects the guest's promise with the same error (the guest cannot have caused it at the call).
5. **Codec** (`@riftydev/isolate-guest` `host-values.ts`, one module for both sides). One value,
   bytes `tag u8` + payload, little-endian: `0` undefined, `1` null, `2` false, `3` true, `4`
   number (f64: `-0`, `NaN`, `±Infinity` exact), `5` string of code units ≤ U+00FF (`u32`
   length, a byte each), `6` other string (`u32` length, UTF-16 code units: lone surrogates exact),
   `7` bytes (`u32` length), `8` array (`u32` count, items), `9` plain object (`u32` count, key
   as a `5`/`6` string + value). Edges, each loud or exact, never converted:
   - crosses exactly: `undefined` as the whole value, a property or an item; `__proto__` as an
     ordinary own key (defined, never set); integer-like keys in JS order; a `Uint8Array` of any
     class (`Buffer`) as its own range, arriving as a plain `Uint8Array` with its own buffer;
   - refused (`TypeError`): functions, symbols, bigints, any object but a plain object (prototype
     `Object.prototype` of the producing realm — a null-prototype object too: its prototype would
     not cross), an array (`Array.prototype`, dense, no own key but indices and `length`) or a
     `Uint8Array`; accessors, non-enumerable or symbol-keyed own properties, holes, Proxies, cycles;
   - a value reached twice crosses twice (no identity), counted twice against the size bound.
   Reading guest values (goal: «only what internal-slot checks admit»): the guest bundle encodes,
   in the guest's realm, through intrinsics captured before guest code (descriptors, never `[[Get]]`
   of an accessor; typed arrays by their internal slots). Proxies run no trap: every run records the
   Proxies its realm makes by rifty's one mechanism, `proxyIdentity` (`runtime-js/internal/proxy-identity.ts`,
   as the vm membrane and fetch use it): `Proxy` and `Proxy.revocable` wrapped before guest code,
   their source text the natives' (`installToStringMask`). In every run, with functions or not: one
   realm shape, no second wrapper. V8 has no in-realm Proxy test, and isolated-vm's copy would run
   getters. The record sits under `Symbol.for('rifty.proxy-identity')`: a guest that replaces it
   breaks only its own calls' check (the worker and the consumer still judge the bytes; compat
   `__rifty` row). The worker checks the bytes against the
   format and bounds before a frame leaves (a non-escaped guest cannot make them wrong); the
   consumer decodes them as hostile input (an escaped worker can) into fresh values of its realm.
   The consumer's results are encoded by the same codec, Proxies told by `util.types.isProxy`; the
   worker decodes them and hands them to the isolate by isolated-vm's copy of its own values.
6. **Limits**, each passing one a `RangeError` `ERR_ISOLATE_HOST_FUNCTION_LIMIT`:
   - a value's encoded size ≤ 32 MiB, each way (Cloudflare RPC's per-call bound; images and
     documents fit; the result must fit the isolate too — `memoryLimitMb`);
   - the arguments of one run's calls in flight ≤ 32 MiB in total (what the consumer holds for a
     guest at once is bounded, not 64 × 32 MiB — encoded: decoded in the consumer, 32 MiB of tiny
     items is up to ~0.6 GiB RSS and seconds of its event loop, README §Host functions);
   - ≤ 64 calls in flight per run;
   - nesting ≤ 64 objects/arrays (decoders recurse; JSON data is far shallower).
   Not limited by rifty: calls per run, a call's duration (it counts against `timeoutMs`), the
   consumer's own quotas (its own wrapper: README).
7. **Wire** (ADR-0563 §3 extended). Run request: `functions: string[]` (the names, in option
   order). Worker → consumer: frame `call` (kind 9) addressed to the run, payload `u32be id,
   u32be index, value bytes` (≤ 8 + 32 MiB, refused before buffering past it). `id` is 1, 2, 3, …
   per attempt; any other id, an index outside the names, bytes the codec refuses, a call past
   64 in flight or past 32 MiB in flight, a run given no functions: a protocol violation (the worker
   is killed, ADR-0563 §3). Consumer → worker: the value's bytes (`bytes` line, ADR-0563
   Corrections 2026-11-30) then `{"type":"result","call","id","ok"}`; `ok: false` carries
   `{ name, message, code? }` (`name` `Error`, `TypeError` or `RangeError`), built in the guest's
   realm. A result for a run the worker no longer holds is dropped.
8. **Delivery in the guest.** A result is its own host task into the isolate (as a timer's
   `fire`, ADR-0558): the promise settles there, its reactions run in that turn. A pending call
   holds the guest's loop (one keepalive ref, as a libuv request); Node's analogue is an
   outstanding I/O request (`fs.stat` in the carrier's stand-in). Gated as `fire`: past the
   run's `running` phase nothing is delivered.
9. **Endings.** The run's end (goal I5): its first `process.exit()` or fatal error, the return of
   its natural end's last `'exit'` listener, the kill, abort or loss. The guest starts no call
   once its process is exiting, except from a natural end's `'exit'` listeners (Node runs I/O
   started there; it never completes); the worker sends no `call` once the run's terminal frame is
   out. The consumer aborts every pending function's signal when it settles the run — terminal
   frame, deadline, abort, `destroy()`, violation, loss — and drops what such a function answers
   later (attached handlers: no unhandled rejection). A `call` frame of a run the consumer already
   settled (cancelled) is judged for format and dropped, nothing started. A function is started in
   a microtask after its frame is read; a run that ended meanwhile hands it an aborted signal.
10. **At most once** (goal I6, user В2). The consumer records each function it starts (never the
    worker's word). A run that started one is never rerun: its worker's loss — or any rejection by
    its worker after that, in any attempt (a rerun lost or out of time, a violation, a failed write,
    an `error` frame) — rejects `code: 'ERR_ISOLATE_HOST_FUNCTION_CALLED'`, the worker's reason
    first, then «a host function was called: its outcome is unknown, the run was not repeated».
    A run that started none reruns once, as ADR-0563 §6. Rejected: rerun with an idempotency key
    (goal, rejected routes).
11. **Placement** (goal I8). A run with functions is alone on its worker: placed only on a worker
    with nothing running (the warm idle one, else a new one), no other call placed beside it, its
    request flagged `solo` — the worker's exhaustion is its own `memory` (ADR-0563 §5), and no
    neighbour can lose its worker. Cost: one worker per run with functions in flight (a serial
    service pays nothing: the warm worker; 8 at once spawn up to 8). Only the pool's one warm idle
    worker is kept; measured (README §Host functions, 2026-12-09, `pdf.cjs` over the four-library
    template, 10 rounds): at 4 at once `exec` 911 → 1142 ms and 6 → 31 workers spawned, at 8
    1109 → 1564 ms and 11 → 71; at 1 no difference (552 → 560 ms). Keeping more workers warm for
    such runs is a knob this contract is deliverable without (§Simplicity): the user's trade-off.
    Alternative rejected: packing it SHARD to a worker as any run. Its price is in wrongly failed
    runs: a neighbour's exhaustion of the shared worker (a RSS crossing with no culprit, a
    catastrophic V8 error, ADR-0563 §5–6) loses every run on it; today those rerun once alone and
    succeed, a run that already called would reject `ERR_ISOLATE_HOST_FUNCTION_CALLED` — a result
    changed beyond delay (goal I8) — and its own exhaustion would read as such a loss, not
    `memory`. Every such loss of a packed worker would fail up to 3 neighbours that called.
12. **Host errors.** A throw or rejection of the function, of any value: if it is an `Error`
    (`util.types.isNativeError`: a Proxy of one is not) whose `message` reads as a string, the guest gets `new Error(message)`
    and its `code` if that reads as a string or number; otherwise `The host function "<name>" failed`,
    no code. The guest's error has `stack` `Error: <message>` — no frame of either side — and no
    other field. What the message says is the consumer's.
13. **Mechanism sweep** (fault-classes §Class-kill). Correlations at the consumer ↔ worker
    boundary before this: run ids addressing frames (ADR-0563 §3), guest timer ids over the bridge
    (ADR-0558). A call id is not a third addressing: it rides inside the run's frame, judged by the
    same per-worker chokepoint (`#maxPayload`/`#onFrame`) against the run's own state — a counter
    and a map of pending calls, no lock, no epoch (an attempt resets both).

Rejected: positional arguments (3.); a rejected promise for a refused call (the refusal is the
guest's own at the call, as Node's argument errors); a global instead of a module; isolated-vm's
copy as the codec (getters, Date/Map, its own error shape); a frame `abort` to the worker (every
end is the consumer's to know, goal Decisions); a result over JSON or base64 (bytes, ADR-0563
Corrections 2026-11-30); a run with functions sharing its worker (11.).

## Consequences

- Corrects ADR-0568 §1 («plain data and bytes only»): one option, `hostFunctions`, holds functions;
  every value they pass stays plain. And §3, its copy of live-sandbox I8 and ADR-0563 Corrections
  2026-11-22 («input is bytes, so §6's rerun stays idempotent»): a run that started a function is
  not rerun (10.). ADR-0563 §6 «each reruns once» holds only for runs that started none.
- A function's effects are not rolled back with a killed run's files; `ERR_ISOLATE_HOST_FUNCTION_CALLED`
  means «outcome unknown»: the consumer decides whether to repeat.
- A function that awaits an op on its own run's sandbox waits until the run's deadline (live-sandbox
  I4 queue); the run's files are in the worker meanwhile.
- A guest that reaches rifty's own process-exit state (`Symbol.for('rifty.runtime-js.process-lifecycle.v1')`)
  and resets it can start a call while its `process.exit()` runs its `'exit'` listeners; the consumer
  aborts it at the run's end (breaking its own rifty is the guest's business, compat `__rifty` row).
- Concurrent runs with functions cost a process each (11.); `runCode` with functions on a busy pool
  pays a cold worker (~130 ms).
- Directions, not scoped: functions marked repeatable (research (в)); a synchronous call
  (`applySyncPromise`); a guest cancelling its own call; `fetch` served by a function.
