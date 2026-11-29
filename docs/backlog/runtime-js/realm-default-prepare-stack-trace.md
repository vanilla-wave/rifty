---
area: runtime-js
status: ready
title: Every realm rifty creates formats `stack` through Node 24's default `Error.prepareStackTrace`
created: 2026-09-24
why: Chromium/V8 realms have no default hook and fix a stack's header at construction, so `stack` and the fatal report lose the message of every Node error built `super()`-then-`message` (url, Blob, TextDecoder; events and streams as their Node sources land), a reassigned message, and `[CODE]`; hooks that chain to the default take another branch
user_story: As an agent running a Node program on rifty, I want `err.stack` and the uncaught-error report to name the error as Node does, but today a Node error's stack reads a bare `TypeError` and `stackback` formats with its own fallback
sources: [docs/backlog/runtime-js/reference/vm-run-in-this-context-offsets-evidence.md, docs/adr/runtime-js/0450-project-vm-script-offsets-through-one-owned-stack-hook.md, docs/adr/runtime-js/0581-one-realm-owner-of-error-preparestacktrace-node-s-default-hook-and-one-kisnodeerror-per-realm.md, docs/public/compat/modules.md]
code: [packages/runtime-js/src/internal/error-stack-hook.ts, packages/runtime-js/src/builtins/vm/script-offsets.ts]
---

## Context

Node v24.16.0 `internal/bootstrap/realm` `setupPrepareStackTrace` installs
`Error.prepareStackTrace = ErrorPrepareStackTrace` (writable, non-enumerable,
configurable) and V8's prepare-stack-trace callback; `lib/internal/errors.js`
`prepareStackTraceCallback` calls the creation realm's hook if it is a function,
else the main realm's, else `defaultPrepareStackTrace`: `kIsNodeError in error`
→ `` `${name} [${code}]: ${message}` ``, else `ErrorPrototypeToString`, frames
joined by `\n    at `. Formatting runs on a stack's first read (source read
from the v24.16.0 binary: `node --expose-internals`, `internalBinding('builtins').natives`).

rifty's guest realms are V8 without that callback (isolate: isolated-vm's V8;
Workbench/SDK: Chromium realms and workers). Measured on main `41e7d5af3`,
isolate guest, 2026-11-29 (browser hosts: the draft PR's RED lanes):
no slot; V8 fixes the header at construction (`changed-before-access` keeps
the old message); a function hook is already called lazily (`hook-at-construct`
0, `capture-hook` `[0,"h",1]`). Each copy of Node's `internal/errors` has its
own `kIsNodeError` or none (url-legacy, node-encoding: none; node-blob: own;
PRs #471/#472/#482 add their own), and node-blob/#472/#482 fix the header
eagerly (`nodeStack`), which breaks laziness.

| row (carrier `stack-hook-programs.ts`) | Node v24.16.0 | isolate today |
|---|---|---|
| slot | data, `ErrorPrepareStackTrace`, length 2, w/¬e/c | absent |
| `class E extends Error{constructor(){super();this.message='late'}}` header | `Error: late` | `Error` |
| `e.message='b'` before first read | `Error: b` | `Error: a` |
| `require('url').format(1)` header | `TypeError [ERR_INVALID_ARG_TYPE]: The "urlObject" …` | `TypeError` |
| `new TextDecoder('nope')` header | `RangeError [ERR_ENCODING_NOT_SUPPORTED]: …` | `RangeError: …` |
| one `kIsNodeError` across url/TextDecoder/Blob | same ×3 | none, none, other |
| `prev = Error.prepareStackTrace; … prev(e, s)` | `W:Error: late` | throws `prev is not a function` |
| stackback@0.0.2 on an error with own `toString` | `Error: a` | `custom toString` |
| uncaught `err.message='new'` (stack unread) | `Error: new` | `Error: old` |

Engine probe 2026-11-29, extended after review round 1 (N7) (no rifty; `page.evaluate` + a
Blob-URL worker, page = worker on every row, Playwright 1.60 driving each binary; Node row for
reference — Node's own callback, not bare V8; script `reference/realm-stack-hook-engine-probe/`):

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
| own format: no slot / non-function / deleted (`Reflect.deleteProperty`) | `Error: late` | `Error: late` (lazy) | `Error` (fixed at construction) |
| `new Function` strict text, own keys | 75 chars, `length,name,prototype` | same | same |

## Challenge

challenge: 2026-11-29 — 8 problems (fresh reviewer; verified, resolved below)

1. no-COI SDK runs `node` in place in the toolchain owner realm, which had no seam; the reused realm kept a guest's slot → seam added, slot restored per process (Acceptance 2).
2. production Workbench loads kernel-worker and node-entry bundles into one realm, two module copies → owner and symbol realm-wide (Acceptance 4).
3. #471/#472/#482 carry their own symbol and `nodeStack` → bound and flipped in this PR when main has them (Acceptance 4).
4. no-COI `vm` contexts are the rewrite engine sharing the host `Error` → declared (Out of scope).
5. Chromium 108 floor not covered → one run per carrier on 108 (Acceptance 9).
6. isolate fatal `E [Error]: late` vs Node `-e` `Error: late` → named, owner the deferred header item (Out of scope).
7. accessor mode untested; fault rows wrong for it → `stack-hook-after-offset-script`, fault matrix split.
8. bound/Proxy hooks ignored by V8 without the callback → `stack-hook-bound-proxy` pinned, compat ❌.

## User scenario

An agent runs `node main.js` on the isolate host, the COI Workbench or the
no-COI SDK. `main.js` calls `require('url').format(1)` inside a `try`, logs
`e.stack`, then uses stackback@0.0.2 (vitest's dependency through
why-is-node-running) to read an error's CallSites, then throws an error whose
message it set after `super()`. stdout and the fatal report carry the same
header text Node prints: `TypeError [ERR_INVALID_ARG_TYPE]: The "urlObject"
argument must be …`, `Error: a` (not the error's own `toString`), `E [Error]:
late` / `Error: late`.

## Acceptance

1. Carrier `tests/browser-unit/fixtures/stack-hook-programs.ts` (stdout
   programs and fatal programs) runs through the ADR-0571 `node <file>`
   carrier against live `node` v24.16.0 on the COI Workbench
   (`tests/browser-unit/node-file-parity.spec.ts`), the no-COI SDK
   (`tests/no-coi/node-file-parity.spec.ts`) and the isolate guest
   (`packages/isolate-host/tests/node-file.test.ts`); every row is `"node"` in
   `node-file-pins.json` except the declared gaps below, each an exact pin that
   still differs from Node (a fix or a regression reds it) → scenario
2. In every realm rifty creates (isolate guest run, kernel Node workers incl.
   worker_threads and no-COI children, the no-COI toolchain owner realm that
   runs `node` in place, the REPL worker) `Error.prepareStackTrace` before guest code
   is Node's: data property, writable, non-enumerable, configurable, a strict
   function named `ErrorPrepareStackTrace`, length 2, own keys `length, name,
   prototype`, Node's source text; `Error.prepareStackTrace(err, sites)` equals
   the native-joined stack of `err` with Node's header (`stack-default-hook`);
   `Object.getOwnPropertyNames(Error)` in Node's order; a realm reused for
   several in-place `node` processes (no-COI owner) restores a changed
   `Error.prepareStackTrace` / `Error.stackTraceLimit` when each ends (Node
   starts each process with its default); an unchanged one is left alone (a
   frozen `Error` keeps exit 0), a changed one that cannot go back (frozen
   after a hook was set) leaves the program's status and exit code as they are
   and retires the realm, the next command running in a new one
   (`stack-hook-then-frozen-error`, `stack-after-retired-realm`,
   `stack-error-prevent-extensions`, `stack-frozen-error`, last in each corpus;
   `node-process-globals.test.ts`) → scenario
3. Header laziness: an error's header is read from `name`/`message` (and
   `code` for a Node error) on the first read of `stack` and fixed after it,
   for `new Error`, subclasses, `AggregateError`, `Error.captureStackTrace(obj)`
   (`stack-header-lazy`, `stack-capture-limit`) → scenario
4. Every rifty copy of Node's error classes carries the realm's one
   `kIsNodeError` (`@riftydev/io/errors`) and gets `Name [CODE]: message`:
   url-legacy, node-encoding, node-blob on main (`stack-node-errors`,
   `stack-node-errors-web` `one-symbol`); node-blob's eager `nodeStack` is
   removed. With no function in the slot (deleted, non-function,
   `undefined`) Node still formats its errors with its default; every copy
   calls `settleNodeErrorStack` (`@riftydev/io/errors`) where Node's code fixes
   frames (constructor end, after `Error.captureStackTrace`), which then formats
   the stack through the realm default at that point (`stack-hook-fallback-node-errors`:
   url, Blob, TextDecoder ×2 equal Node on the isolate; main gave `TypeError` and
   TextDecoder's without `[CODE]`, Blob right). Owner and symbol are realm-wide, not module-wide: a second bundle's
   copy in the same realm (production Workbench: kernel worker + node-entry
   bundles) delegates to the first (`error-stack-hook.test.ts`, two module
   instances). PRs #471/#472/#482 land with their own `Symbol('kIsNodeError')`
   (generated `errors.js`, isolate `node-errors.ts`) and an eager `nodeStack`:
   when main has them, this PR binds their copies to the realm symbol (one
   shared generator step for the generated `errors.js`), removes `nodeStack`
   and flips their bare-header rows; a row still pinning the bare header reds → ADR-0581
5. A guest assigning, chaining to, restoring a hook sees Node's values and
   text: identity read back, receiver `Error`, CallSite array, throw
   propagation, nested format, `prev(e, s)` with Node's header (`stack-guest-hooks`),
   stackback@0.0.2's `save || FormatStackTrace` taking Node's branch
   (`stack-hook-stackback`); after a `vm` script with offsets (every vitest run)
   the same rows run against ADR-0450's accessor, its declared read-back rows
   pinned (`stack-hook-after-offset-script`) → scenario
6. One owner: `internal/error-stack-hook.ts` holds the default, the slot
   API the ADR-0136 window uses and ADR-0450's accessor; the accessor's
   default read back is the realm default itself (identity kept across the
   first offset script); ADR-0450/0136 carriers stay green
   (`script-offsets*.test.ts`, `own-source-url*`, `source-map-remap`,
   `cjs-stack-*`, browser-unit `vm-script-offsets`, `cjs-stack-boundary`) → ADR-0581
7. Fatal report: `throw-late-message`, `throw-message-reassigned`,
   `throw-node-error`, `reject-late-message` print the late/new message and
   `[CODE]` header on every host (main: `Error`, `Error: old`, `TypeError`).
   Isolate (Node's report, ADR-0571): their remaining difference is the
   deferred source header, and for the rejection inspect's class prefix
   (`E [Error]: late`, Out of scope). Workbench and SDK print main's fatal text
   (ADR-0571 Decision 3, process.md «Fatal error stderr bytes»): rifty frames,
   no class prefix, no `{ code }` block, no trailer — pinned as there.
   `throw-message-getter-throws` (a `message` getter that throws) equals Node
   on the isolate: the hint only → ADR-0581
8. The in-process host keeps Node's own slot (`error-stack-hook.test.ts`;
   install is a no-op where the slot exists) → ADR-0581
9. Chromium 108 (ADR-0469 floor): the engine facts the mechanism relies on,
   probed without rifty in a page and a dedicated worker on Playwright 1.28.1's
   `chromium-1033` (108.0.5359.29) and on 148.0.7778.96, are equal (table
   below); a difference is declared. The carriers do not reach the stack rows
   on 108: the no-COI harness stops at boot (`WebAssembly.Compile is disallowed
   on the main thread`), the COI page closes after 12 rows — the floor's known
   reds (`distribution/chromium108-coi-browser-unit-reds`) → ADR-0581
10. The owner object a guest can reach (registry slot) is frozen and takes no
   caller-supplied code: a guest holding the key cannot change later stacks
   or the next process's (`error-stack-hook.test.ts` fault row) → ADR-0581
11. Cost reported per host: `new Error()` + first `.stack` old vs new, warm
   isolate `runCode('1')`, bundle bytes → ADR-0581

## Reference contract

- Oracle: Node v24.16.0 (`/home/user/.local/node/node-v24.16.0-linux-x64`), live per carrier run.
- Mechanism: `lib/internal/errors.js` `ErrorPrepareStackTrace` /
  `defaultPrepareStackTrace` / `kIsNodeError`, `internal/bootstrap/realm`
  `setupPrepareStackTrace`, reused as source (no source-map branch).

## Parity cases

1. `stack-default-hook`: rows `desc`, `error-own-keys`, `typeof`, `proto`, `own-keys`, `toString`, `call-empty`, `call-object`, `call-sites`, `stackTraceLimit` — RED isolate (absent) → scenario
2. `stack-header-lazy`: `late-message`, `late-message-defined`, `late-name`, `changed-before-access`, `fixed-at-first-access`, `proto-toString-ignored`, `own-toString-ignored`, `name-getter`, `empty`, `multiline`, `aggregate-late`, `cause`, `stack-set-first`, `stack-desc`, `hook-once`, `hook-at-construct`, `vm-this-context` — RED isolate → scenario
3. `stack-capture-limit`: `capture-*`, `limit-0`, `limit-2`, `limit-undefined`, `limit-deleted` — RED isolate (`limit-0` via the default) → scenario
4. `stack-guest-hooks`: `assign` (non-enumerable after assignment), `receiver`, `callsites`, `installed-after-construct`, `hook-throws`, `nested`, `chain`, `chain-node-error`, `restore` — RED isolate → scenario
5. `stack-hook-stackback`: `callsites`, `stack-after`, `own-toString`, `node-error`, `restored` — RED isolate (`own-toString`) → scenario
6. `stack-node-errors` (`url-format`, `message-before-access`, `code-before-access`, `fixed-at-first-access`, `default-call`, `handwritten`) and `stack-node-errors-web` (`decoder`, `decoder-fatal`, `blob`, `blob-message-before-access`, `one-symbol`) — RED isolate → ADR-0581
7. `stack-realms` (worker_threads: slot, late header in a worker, posted and uncaught error read in main) and `stack-vm-contexts` (`runInNewContext`) — browser hosts → scenario
8. `stack-hook-after-offset-script` (accessor mode, incl. `deleted`, `deleted-then-offset-script`), `stack-hook-bound-proxy`, `stack-hook-getter` (reads per format; a getter throwing on its second read), `stack-hook-fallback-node-errors` (url, Blob, TextDecoder ×2 under `delete` / non-function / `undefined`) → ADR-0581
8a. Realm reuse, last in each corpus: `stack-hook-then-frozen-error`, `stack-after-retired-realm`, `stack-error-prevent-extensions`, `stack-frozen-error` → ADR-0581
9. Pinned guards of neighbouring gaps: `stack-callsite-shape` (a CJS frame's CallSite getters), `stack-esm-source-map-window` (`Error.prepareStackTrace` while an inline-source-mapped ES module evaluates; browser hosts) → ADR-0581
10. Fatal: `throw-late-message`, `throw-message-reassigned`, `throw-message-reassigned-after-stack`, `throw-node-error`, `throw-message-getter-throws`, `reject-late-message` → scenario

## Fault matrix

Boundary: builtin prototype → guest patch (same realm; `fault-classes.md`).
One serializing owner of the slot: `internal/error-stack-hook.ts`; writers
through it: guest (as in Node), ADR-0450 first offset script, ADR-0136 window,
`settleNodeErrorStack` (borrows the slot for one read, restores it as found).
Two more writers restore by descriptor and compose with it: the `vm`
own-`sourceURL` probe (`builtins/vm/own-source-url.ts`, borrows the slot and
`stackTraceLimit` for one probe error — it must run with V8's view of the slot,
not the owner's) and the per-process restore (`internal/node-process-globals.ts`,
puts back what the realm had when a process started).

| axis × operation | honest outcome | artifact / fault target | trace |
|---|---|---|---|
| `sibling-drift` × a copy of Node's errors with its own `kIsNodeError` | its header is bare: the carrier row of that copy reds | `stack-node-errors*` rows; a later unit adds its rows | → ADR-0581 |
| `sibling-drift` × a second default formatter (ADR-0136 `renderDefaultStack`) | removed: the window's no-function fallback is the realm default | `source-map-remap.test.ts` | → ADR-0581 |
| `observable-order` × guest replaces `Error.prototype.toString` | the default reads the captured intrinsic (Node's primordial) | `proto-toString-ignored` | → scenario |
| guest `delete` / non-function in the slot | rifty's copies of Node's errors: Node's header, settled where Node fixes frames; other errors: V8's own format (no `[CODE]`; header at construction on 148/isolated-vm, late on 108): pinned gap | `stack-hook-fallback-node-errors` (`node`), `stack-hook-fallbacks` | → ADR-0581 |
| non-function after an offset script (accessor) | Node's default formats; the read-back is the default, not the value (ADR-0450 ❌) | `stack-hook-after-offset-script` | → ADR-0581 |
| `delete` after an offset script | the accessor is gone: as before an offset script; the next offset script re-installs it (`typeof` `'function'`, Node `'undefined'`) | `stack-hook-after-offset-script` `deleted*` | → ADR-0581 |
| guest holds the owner's registry key | frozen object, no caller-supplied code: nothing beyond `Error`/`vm` | `error-stack-hook.test.ts` | → ADR-0581 |
| `sibling-drift` × two bundles' module copies in one realm | one owner and one symbol per realm (registry slots on `globalThis`) | `error-stack-hook.test.ts` | → ADR-0581 |
| `torn-state` × a reused realm's next in-place `node` process | a changed slot / `stackTraceLimit` restored at process end, an unchanged one left; a changed one that cannot go back keeps the program's status and retires the realm (`requiresTermination` after the result) | `captureNodeProcessGlobals` | → ADR-0581 |

## Out of scope

- After `Error.prepareStackTrace = <non-function>` or `delete Error.prepareStackTrace`
  Node keeps its default. rifty: its copies of Node's errors keep Node's
  header, fixed where Node fixes frames (Node: on first read); every other
  error falls back to V8's own format (header at construction on Chromium 148
  and isolated-vm, read late on Chromium 108): compat ❌ modules.md, pinned
  `stack-hook-fallbacks`. After an offset script `delete` removes ADR-0450's
  accessor the same way, and the next offset script puts it back.
- A getter in the slot: Node's callback reads it twice per format (creation
  realm, then main realm), V8 once; a getter that throws on its second read
  throws in Node, not in rifty. Engine boundary, pinned `stack-hook-getter`.
- Chromium 108 (V8 10.8): `Object.getOwnPropertyDescriptor(err, 'stack')`
  formats the stack then (Node, 148: on the value's read), so a message set
  after it is missing there (engine probe row `headerAfterDescriptorRead`).
- Isolate fatal report of an unhandled rejection: no inspect class prefix
  (`Error: late`, Node `E [Error]: late`; throws have it), owner
  `runtime-js/fatal-report-node-shape` (pinned `reject-late-message`).
- A reused no-COI realm after `Object.freeze(Error)` with nothing changed:
  the next process sees the frozen `Error` (as on main; Node's is fresh), with
  other frozen globals, `runtime-js/reused-realm-frozen-globals`.
- Source-map branch (`--enable-source-maps`, `process.setSourceMapsEnabled`,
  `module.setSourceMapsSupport` → `prepareStackTraceWithSourceMaps`): the realm
  default never maps; the two functions are absent today, owner
  `runtime-js/process-module-loader-surface`.
- A CJS module's CallSites read as eval code (`isEval()` true, `getFileName()`
  null; pinned `stack-callsite-shape`), owner `runtime-js/cjs-module-callsite-eval-shape`.
- Node's `overrideStackTrace` (internal per-error formatter): no rifty internal uses it.
- Hand-written rifty errors (`Object.assign(new TypeError(m), { code })`) are
  not Node's class shape: their bare header stays (`handwritten` row pinned),
  owner `runtime-js/node-error-code-label`.
- Cross-realm hook resolution (Node: the creation realm's hook, then the main
  realm's; V8: the reading realm's): rifty creates no second V8 realm a guest
  reads errors across (workers clone). `vm` contexts: QuickJS (ADR-0142) or,
  the no-COI default, the rewrite engine (ADR-0383), whose contexts share the
  host's `Error` — there `typeof Error.prepareStackTrace` reads `'function'`
  and a context's assignment is the host's (Node: `'undefined'`, local to the
  context); pinned per host (`stack-vm-contexts`), owner ADR-0383's engine.
- A bound function or a Proxy in the slot (before an offset script): V8
  without the embedder callback calls only plain functions; the stack keeps
  V8's own format (Node calls them). Pinned `stack-hook-bound-proxy`.
- The in-process host: rifty's own copies of Node's errors run in Node's
  realm, whose default keys on Node's `kIsNodeError`; their header is bare there.
- The isolate's `node -e require(file)` fatal report prints inspect's class
  prefix (`E [Error]: late`) where Node's `-e` prints its decorated stack raw
  (`Error: late`): part of the deferred header, `runtime-js/sync-uncaught-header-throw-site-source`.
- The isolate's worker_threads ceiling (ADR-0557): pinned.
- The fatal report's source header (`<file>:<line>`, source, caret): deferred,
  `runtime-js/sync-uncaught-header-throw-site-source` (ADR-0571).
- What a module rifty transforms (ADR-0136 window: TypeScript through a
  transform provider) reads in the slot while it evaluates: not measured; a
  guest's own inline source map takes no window (`stack-esm-source-map-window`, Node's).

## Decisions

- One owner module `runtime-js/src/internal/error-stack-hook.ts`; ADR-0450's accessor moves into it (ADR-0581).
- Realm `kIsNodeError` lives in `@riftydev/io/errors` (lowest tier holding Node error copies: io streams/events in #471/#482) (ADR-0581).
- Installed at the realm seams (`installNodeRuntime`, `worker-entry.ts`, no-COI toolchain owner, isolate `setUp`); a realm that has the slot keeps it (ADR-0581).
- Realm-wide owner and symbol through `Symbol.for`-keyed, non-enumerable `globalThis` slots (precedent `sandbox-toolchain-realm.ts`); `Symbol.for('kIsNodeError')` as the symbol itself rejected (`Symbol.keyFor` would differ from Node) (ADR-0581).
- Data property, not an accessor, until an offset script: Node's descriptor and identity; fallback rows are the price (ADR-0581).
- `fatal-report-reassigned-message` closes with this unit (its row is `throw-message-reassigned`) (ADR-0581).
