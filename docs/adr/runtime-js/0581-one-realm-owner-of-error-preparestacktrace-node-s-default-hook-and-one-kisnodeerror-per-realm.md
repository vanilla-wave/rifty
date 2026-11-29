# ADR 0581: One realm owner of Error.prepareStackTrace: Node's default hook and one kIsNodeError per realm

Status: Accepted
Date: 2026-11

> TL;DR: every realm rifty creates gets Node 24's `ErrorPrepareStackTrace` as
> a data property before guest code, so V8 formats each stack on its first
> read with Node's header (`Name [CODE]: message` keyed on one `kIsNodeError`
> per realm, `@riftydev/io/errors`); one module owns the slot, ADR-0450's
> accessor included.

Corrects ADR-0450 §3 (owner and default; dated note there) and its
Consequences line «Chromium's `undefined` default hook before any offset
script». Contract (`runtime-js/realm-default-prepare-stack-trace`) deleted on done (PR #487);
its engine probe stays at `backlog/runtime-js/reference/realm-stack-hook-engine-probe/`.

## Context

Node v24.16.0 (`internal/bootstrap/realm` `setupPrepareStackTrace`,
`lib/internal/errors.js`): V8's prepare-stack-trace callback formats every
stack on first read — the creation realm's `Error.prepareStackTrace` if a
function, else the main realm's, else `defaultPrepareStackTrace`
(`kIsNodeError in error` → `` `${name} [${code}]: ${message}` ``, else
`ErrorPrototypeToString`). Node's error classes call `super()` and define
`message` after, so Node's header depends on the late read.

rifty's guest realms are V8 without that callback: isolated-vm (isolate
guest), Chromium pages/workers (Workbench, SDK). Measured on main `41e7d5af3`
(2026-11-29): no slot; V8 fixes the header at construction; a JS hook is called
lazily, once, receiver `Error` (isolate rows `hook-at-construct`, `capture-hook`;
Chromium 148: ADR-0450 evidence). Copies of Node's `internal/errors` each had their own
`kIsNodeError` or none, and some fixed the header eagerly (`nodeStack`).

Engine probe (no rifty; `page.evaluate` + a Blob-URL worker, page = worker on
every row; Node's row is Node's own callback, not bare V8;
`realm-stack-hook-engine-probe/probe.js`):

| fact | Node v24.16.0 | Chromium 108.0.5359.29 | Chromium 148.0.7778.96 |
|---|---|---|---|
| data-property hook: calls at construct / after 2 reads | 0 / 1 | 0 / 1 | 0 / 1 |
| hook header of `Late`; `captureStackTrace` then `message` | `Error: late` ×2 | same | same |
| receiver `Error`, CallSites, frame count = native | yes | yes | yes |
| a throwing hook, two reads | throws twice | throws twice | throws twice |
| `stackTraceLimit = 0`: hook called with | `[]` | `[]` | `[]` |
| accessor slot: honoured, getter reads per format | yes, 2 | yes, 1 | yes, 1 |
| header after `getOwnPropertyDescriptor(e,'stack')` then `message` | `after` | **`before`** | `after` |
| header after `Object.keys(e)` then `message` | `after` | `after` | `after` |
| bound hook called | yes | no | no |
| own format: no slot / non-function / deleted | `Error: late` | `Error: late` (lazy) | `Error` (fixed at construction) |
| `new Function` strict text, own keys | 75 chars, `length,name,prototype` | same | same |

## Candidates

1. **Per-copy eager header** (`nodeStack` in node-blob, #472, #482): Node's
   text only when `message`/`code` never change before the first read; no
   default hook for guests; one more copy per unit. Killed.
2. **Accessor from realm boot** (catch `delete` / non-function, keep Node's
   fallback): Node's slot is a data property; a getter cannot tell V8's read
   from a guest's, so a guest reading back gets a wrapper. Killed; the
   fallback rows are a declared gap.
3. **`kIsNodeError` by symbol description** (any `Symbol(kIsNodeError)`):
   userland copies of Node's errors would get a `[CODE]` header Node never
   gives them. Killed.
4. **Module-level owner and symbol**: the production Workbench loads the
   kernel-worker and node-entry bundles (separate Vite `?worker&url` builds)
   into one realm, two copies of each module; copy B's errors miss copy A's
   symbol, copy B's accessor wraps copy A's default. Killed (review 2026-11-29).
5. **`Symbol.for('kIsNodeError')`** as the symbol: realm-wide, but
   `Symbol.keyFor` differs from Node. Killed.
6. **Data-property default + one realm-wide owner + one realm symbol** — chosen.

## Decision

1. **Default.** `runtime-js/src/internal/error-stack-hook.ts`
   `installRealmStackHook()` defines `Error.prepareStackTrace` = Node's
   `ErrorPrepareStackTrace` (writable, non-enumerable, configurable; strict;
   Node's source text, made by `Function` so no bundler renames it), which
   calls Node's `defaultPrepareStackTrace` over intrinsics captured at load. No
   source-map branch (`internalPrepareStackTrace` is the default). `Error`'s
   own keys keep Node's order (`captureStackTrace, prepareStackTrace, isError,
   stackTraceLimit`: the two after it are re-defined behind it at install).
2. **Seams.** Called before guest code in `installNodeRuntime` (every kernel
   Node worker: Workbench children, no-COI children, worker_threads), the
   no-COI toolchain owner (runs `node` in place), the REPL `worker-entry.ts`
   and the isolate guest `setUp`. A realm that already has the slot (Node's:
   the in-process host) keeps it. A realm reused for in-place `node` processes
   puts back any changed descriptor of `Error.prepareStackTrace` /
   `Error.stackTraceLimit` as each ends (`captureNodeProcessGlobals`): Node
   starts each process with its default. What cannot go back never replaces
   the program's own result: the command reports its status, exit code and
   flushed effects with `requiresTermination` + `retire`, and the host
   replaces the Worker from the command's activation state (review rounds
   1–2). Within one shell line the realm cannot be replaced (the shell and the
   rest of the line live in it); the next in-place `node` there depends on
   what it could observe (review round 3, S1): only attributes or `Error`'s
   extensibility lost (`Object.freeze(Error)`, seal, `preventExtensions`) — it
   runs, as on main, and sees that `Error` (declared, compat ⚠️ process.md,
   `distribution/no-coi-node-process-realm`; a sealed or non-configurable but
   writable slot gets its value back alone, review round 4); a slot's value
   lost (a hook or a limit set, then `Error` frozen; deleted, then `Error`
   non-extensible; a non-configurable accessor) — it is refused
   (`NotImplementedError('no-coi.nodeAfterRetiredRealm')`, naming the slot and
   what happened).
3. **One `kIsNodeError` per realm**: `@riftydev/io/errors` (no imports, so a
   copy evaluated before the runtime can take it). Realm-wide: the owner and
   the symbol are published once per realm in non-enumerable `Symbol.for`
   slots on `globalThis` (`rifty.runtime-js.error-stack-hook.v1`,
   `rifty.io.kIsNodeError.v1`; precedent `sandbox-toolchain-realm.ts`); a later
   module copy delegates. The published owner is frozen and takes no
   caller-supplied code (the projection is the module's own), so a guest
   holding the key can do nothing `Error` and `vm` do not already allow
   (review round 1, N1). `@riftydev/io/errors` is a declared `exports`
   subpath, not the index: node-encoding is evaluated before the runtime at
   guest-bundle load and io's index needs `TextEncoder` then (measured: the
   guest failed `NodeTextEncoder is not a constructor`); `check:arch` resolves
   cross-package imports through `exports` only. Every rifty copy of Node's
   error classes defines its `kIsNodeError` with it (url-legacy, node-encoding,
   node-blob; node-blob's `nodeStack` removed). A generated `errors.js` takes
   it through its bindings in place of its own `Symbol('kIsNodeError')` (one
   shared generator step once `node-sources.mjs` lands); its carrier rows red
   otherwise. `@riftydev/io/errors` is internal, not consumer API: it exists
   so rifty's own packages share one `kIsNodeError` before io's index can
   load (the convention of `@riftydev/vfs/internal`); no public doc lists it.
   **Fallback** (review rounds 1–3): with no function in the slot at a
   stack's first read Node still formats its errors with its default; V8
   without Node's callback uses its own format. Every copy passes its message
   to `super()` (re-defined after `code`, Node's key order) and nothing else:
   no `stack` read at construction, no write to the realm slot. Chromium 148
   and isolated-vm keep an Error instance's message as of construction and
   read `name` late, so the header there is `Name: message` without
   `[CODE]`; 108 reads the current message. Routes tried for `[CODE]` with
   no function in the slot (`realm-stack-hook-engine-probe/header-routes.js`,
   `run.mjs <108> header-routes.js`; page = worker; the review listed
   fourteen, those reproducible here):

   | route | 148 / isolate | 108 | Node | cost / why not |
   |---|---|---|---|---|
   | A: message to `super` (chosen) | `TypeError: m`, late message no, later hook yes | `TypeError: m`, late message yes | `TypeError: m` (Node's own hook decides) | none |
   | main's eager own data `stack` | `[CODE]`, late message no, later hook **no** | same | — | a stack format per error; a later hook skipped |
   | borrow the realm slot for one read (round 1) | `[CODE]`, later hook **no** | same | — | writes the realm slot; fails on a locked slot / frozen `Error` |
   | `addCodeToName`: own `name`, `captureStackTrace` | `TypeError` | `TypeError: m` | — | the header is not re-taken |
   | the same after deleting `stack` | `TypeError` | `TypeError: m` | — | as above |
   | temporary prototype `name` around `super()` | `TypeError: m` | `TypeError: m` | — | `name` is read late |
   | own `stack` accessor delegating to V8's getter (review round 3) | `[CODE]`, late message yes, later hook yes; after `delete` + `captureStackTrace` `TypeError` (V8's getter back); accessor slot read twice | n/a: `stack` is own **data** on 108 (`TypeError: m`) | — | rejected below |

   **Decided** (the manager, 2026-11-29): A. The only route found without an
   eager read is a per-error own `stack` accessor; rejected because it buys
   Node's `[CODE]` label only for programs that removed the default hook and
   pays in every state: the own getter is observably not V8's shared one
   (Node: `getOwnPropertyDescriptor(e, 'stack').get` equals a plain
   `TypeError`'s), a guest `Error.captureStackTrace(e)` after `delete` gets
   V8's accessor back and loses `[CODE]` (probe `recaptureV8Getter` true,
   `recaptureHeader` `TypeError` on 148 / isolate), an accessor slot yielding
   no function gets one extra read (probe `accessorSlot`: 2 reads per `.stack`
   on 148 / isolate where A takes 1; Node 3 where A takes 2), one
   `defineProperty` per construction in the default state too, and on 108 it
   would change `stack` from a data to an accessor property. Declared with
   this decision: in the no-function states the isolate's `node-errors.ts`
   copy (Blob, EventTarget, AbortSignal) prints `Name: message`, where main's
   eager `nodeStack` printed Node's header. A hook assigned after construction
   is called (nothing was formatted). Round 1's slot-borrowing
   `settleNodeErrorStack` is removed.
4. **One owner.** The module holds the default, the slot API
   (`readPrepareStackTrace` / `writePrepareStackTrace`, ADR-0136 window) and
   ADR-0450's accessor (`installStackProjection()`). The
   accessor's default read back is the realm default itself; the default
   projects offset CallSites once an offset script ran. The window's
   no-function fallback is the realm default (Node's), not a second formatter.
   Two writers outside it restore by descriptor and compose with it: the `vm`
   own-`sourceURL` probe (`builtins/vm/own-source-url.ts`: borrows the slot and
   `stackTraceLimit` for one probe error, it needs V8's own rendering) and the
   per-process restore (`internal/node-process-globals.ts`).
5. **Proof**: ADR-0571's `node <file>` carrier, rows
   `tests/browser-unit/fixtures/stack-hook-programs.ts`, three hosts vs live
   Node; every non-Node row pinned in `node-file-pins.json`.

## Consequences

- `err.stack`, `console.error(err)` and the fatal report read Node's header
  for Node's errors and for messages set after construction; hooks that chain
  to or restore the default (stackback, vite, depd-style save/restore) take
  Node's branch.
- Declared gaps (compat ❌ modules.md): with no function in the slot at a
  stack's first read V8's own format returns for every error, Node's
  included (current `name` + the message as of construction on 148 and
  isolated-vm, so no `[CODE]` and no late message; the current message on
  108); a bound function or Proxy hook is not called; within one shell line a
  later in-place `node` after a retire runs in the frozen `Error` when only its shape was lost (a sealed or non-configurable but writable slot gets its value back) and is refused, naming the slot and the case, when a slot's value was; no-COI `vm` contexts (rewrite engine) share the host's hook;
  source-map branch absent. Not measured: what a module rifty transforms
  (ADR-0136 window, TypeScript through a transform provider) reads in the slot
  while it evaluates — a `node main.mts` with types does not load on the
  browser hosts, and a guest's own inline map takes no window (row
  `stack-esm-source-map-window`: Node's).
- Hand-written `Object.assign(new TypeError(m), { code })` errors keep a bare
  header (`runtime-js/node-error-code-label`).
- The in-process host: rifty's own copies of Node's errors run in Node's realm,
  whose default keys on Node's `kIsNodeError`, so their header is bare there.
  Node's `overrideStackTrace` (internal per-error formatter) is not reproduced:
  no rifty internal uses it.
- A unit adding a copy of Node's errors uses `@riftydev/io/errors`; its rows
  in the carrier prove it.
- Two guest-observable slots on `globalThis` (`Object.getOwnPropertySymbols`),
  as the existing toolchain-realm slots.
- Cost, review round 2, on `9047116c7` vs `origin/main` at #472's merge, under the heavy lock; guest loop of 2000, median of 9 batches
  (`zz-bench-stack`, not committed). Isolate: medians over 5 runs × 2 rounds,
  load 2.8–4.7; no-COI one run each, load ~3; COI main at load 12.9→6,
  head in a later hold at 7.3→6 (the COI pair is noisy). url = a legacy
  `url.format(1)` error (every host); Blob = the isolate's `node-errors.ts`
  copy (a browser's native Blob elsewhere):

  | host | `new Error()` | + first `.stack` | construct url error | url error + `.stack` | construct Blob error | url / Blob, slot deleted |
  |---|---|---|---|---|---|---|
  | isolate | 2.48 → 2.36 µs | 6.07 → 8.85 µs | 4.33 → 4.73 µs | 8.52 → 12.23 µs | 9.33 → 4.60 µs | 4.37 → 4.76 / 9.17 → 4.58 µs |
  | no-COI SDK (Chromium 148) | 17.70 → 18.05 µs | 22.25 → 24.65 µs | 18.80 → 19.70 µs | 23.85 → 27.00 µs | 19.35 → 20.05 µs | 18.95 → 19.55 / 20.20 → 20.30 µs |
  | COI Workbench (Chromium 148) | 5.25 → 5.87 µs | 9.84 → 13.47 µs | 6.72 → 7.82 µs | 11.29 → 16.57 µs | 7.75 → 8.39 µs | 6.70 → 8.20 / 7.88 → 8.23 µs |

  Constructing a Node error without reading `.stack` (invariant 4): url
  +0.4 µs on the isolate (message to `super`, then re-defined for Node's key
  order), the isolate's `node-errors.ts` copy half of main's (main formatted
  every stack eagerly); with the slot deleted the same as with it. Warm
  isolate `runCode('1')` median 30.18–30.29 → 30.45–30.53 ms (within noise).
  `guest.js` against main at round 1: +4 266 B (gzip +810).
  Re-taken on the round-3 head `ac3de07f0` vs `origin/main` `784e4398c`,
  isolate: the lock stayed busy past a 20-minute bound, so unlocked, load
  4.9–6.6 — `new Error()` 2.40 → 2.38 µs, + first `.stack` 6.00 → 9.22 µs,
  construct url error 4.30 → 4.71 µs, url error + `.stack` 9.18 → 13.11 µs,
  construct Blob error 9.40 → 4.68 µs, slot deleted url / Blob 4.46 / 9.36 →
  4.94 / 4.71 µs; `runCode('1')` 36.5 / 33.0 → 36.6 / 33.6 ms.
