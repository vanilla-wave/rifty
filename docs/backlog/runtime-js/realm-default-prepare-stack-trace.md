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

## Challenge

challenge: 2026-11-29 — pending (fresh reviewer, before implementation lands)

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
   worker_threads, the REPL worker) `Error.prepareStackTrace` before guest code
   is Node's: data property, writable, non-enumerable, configurable, a strict
   function named `ErrorPrepareStackTrace`, length 2, own keys `length, name,
   prototype`, Node's source text; `Error.prepareStackTrace(err, sites)` equals
   the native-joined stack of `err` with Node's header (`stack-default-hook`) → scenario
3. Header laziness: an error's header is read from `name`/`message` (and
   `code` for a Node error) on the first read of `stack` and fixed after it,
   for `new Error`, subclasses, `AggregateError`, `Error.captureStackTrace(obj)`
   (`stack-header-lazy`, `stack-capture-limit`) → scenario
4. Every rifty copy of Node's error classes carries the realm's one
   `kIsNodeError` (`@riftydev/io/errors`) and gets `Name [CODE]: message`:
   url-legacy, node-encoding, node-blob on main (`stack-node-errors`,
   `stack-node-errors-web` `one-symbol`); node-blob's eager `nodeStack` is
   removed; PRs #471/#472/#482 flip their bare-header rows when merged → ADR-0581
5. A guest assigning, chaining to, restoring a hook sees Node's values and
   text: identity read back, receiver `Error`, CallSite array, throw
   propagation, nested format, `prev(e, s)` with Node's header (`stack-guest-hooks`),
   stackback@0.0.2's `save || FormatStackTrace` taking Node's branch
   (`stack-hook-stackback`) → scenario
6. One owner: `internal/error-stack-hook.ts` holds the default, the slot
   API the ADR-0136 window uses and ADR-0450's accessor; the accessor's
   default read back is the realm default itself (identity kept across the
   first offset script); ADR-0450/0136 carriers stay green
   (`script-offsets*.test.ts`, `own-source-url*`, `source-map-remap`,
   `cjs-stack-*`, browser-unit `vm-script-offsets`, `cjs-stack-boundary`) → ADR-0581
7. Fatal report: `throw-late-message`, `throw-message-reassigned`,
   `throw-node-error` print the late/new message and `[CODE]` header on every
   host where the report prints the stack; their remaining difference is the
   deferred source header (ADR-0571) → ADR-0581
8. The in-process host keeps Node's own slot (`error-stack-hook.test.ts`;
   install is a no-op where the slot exists) → ADR-0581
9. Cost reported per host: `new Error()` + first `.stack` old vs new, warm
   isolate `runCode('1')`, bundle bytes → ADR-0581

## Reference contract

- Oracle: Node v24.16.0 (`/home/user/.local/node/node-v24.16.0-linux-x64`), live per carrier run.
- Mechanism: `lib/internal/errors.js` `ErrorPrepareStackTrace` /
  `defaultPrepareStackTrace` / `kIsNodeError`, `internal/bootstrap/realm`
  `setupPrepareStackTrace`, reused as source (no source-map branch).

## Parity cases

1. `stack-default-hook`: rows `desc`, `typeof`, `proto`, `own-keys`, `toString`, `call-empty`, `call-object`, `call-sites`, `stackTraceLimit` — RED isolate (absent) → scenario
2. `stack-header-lazy`: `late-message`, `late-message-defined`, `late-name`, `changed-before-access`, `fixed-at-first-access`, `proto-toString-ignored`, `own-toString-ignored`, `name-getter`, `empty`, `multiline`, `aggregate-late`, `cause`, `stack-set-first`, `stack-desc`, `hook-once`, `hook-at-construct`, `vm-this-context` — RED isolate → scenario
3. `stack-capture-limit`: `capture-*`, `limit-0`, `limit-2`, `limit-undefined`, `limit-deleted` — RED isolate (`limit-0` via the default) → scenario
4. `stack-guest-hooks`: `assign` (non-enumerable after assignment), `receiver`, `callsites`, `installed-after-construct`, `hook-throws`, `nested`, `chain`, `chain-node-error`, `restore` — RED isolate → scenario
5. `stack-hook-stackback`: `callsites`, `stack-after`, `own-toString`, `node-error`, `restored` — RED isolate (`own-toString`) → scenario
6. `stack-node-errors` (`url-format`, `message-before-access`, `code-before-access`, `fixed-at-first-access`, `default-call`, `handwritten`) and `stack-node-errors-web` (`decoder`, `decoder-fatal`, `blob`, `blob-message-before-access`, `one-symbol`) — RED isolate → ADR-0581
7. `stack-realms` (worker_threads: slot, late header in a worker, posted and uncaught error read in main) and `stack-vm-contexts` (`runInNewContext`) — browser hosts → scenario
8. Pinned guards of neighbouring gaps: `stack-callsite-shape` (a CJS frame's CallSite getters), `stack-esm-source-map-window` (`Error.prepareStackTrace` while an inline-source-mapped ES module evaluates; browser hosts) → ADR-0581
9. Fatal: `throw-late-message`, `throw-message-reassigned`, `throw-message-reassigned-after-stack`, `throw-node-error` → scenario

## Fault matrix

Boundary: builtin prototype → guest patch (same realm; `fault-classes.md`).
One serializing owner of the slot: `internal/error-stack-hook.ts`; writers:
guest, ADR-0450 first offset script, ADR-0136 window.

| axis × operation | honest outcome | artifact / fault target | trace |
|---|---|---|---|
| `sibling-drift` × a copy of Node's errors with its own `kIsNodeError` | its header is bare: the carrier row of that copy reds | `stack-node-errors*` rows; a later unit adds its rows | → ADR-0581 |
| `sibling-drift` × a second default formatter (ADR-0136 `renderDefaultStack`) | removed: the window's no-function fallback is the realm default | `source-map-remap.test.ts` | → ADR-0581 |
| `observable-order` × guest replaces `Error.prototype.toString` | the default reads the captured intrinsic (Node's primordial) | `proto-toString-ignored` | → scenario |
| guest `delete` / non-function in the slot | V8's own format (header at construction, no `[CODE]`): pinned gap | `stack-hook-fallbacks` | → ADR-0581 |

## Out of scope

- After `Error.prepareStackTrace = <non-function>` or `delete Error.prepareStackTrace`
  Node keeps its default; rifty falls back to V8's own format (header at
  construction, no `[CODE]`): compat ❌ modules.md, pinned `stack-hook-fallbacks`.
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
  realm's; V8: the reading realm's): unreachable — rifty creates no second V8
  realm a guest can read errors across (workers clone, `vm` contexts are QuickJS).
- `vm` contexts (QuickJS, ADR-0142) and the isolate's worker_threads ceiling
  (ADR-0557): as pinned per host.
- The fatal report's source header (`<file>:<line>`, source, caret): deferred,
  `runtime-js/sync-uncaught-header-throw-site-source` (ADR-0571).
- The ADR-0136 window shows rifty's remap dispatcher as `Error.prepareStackTrace`
  while a source-mapped module evaluates (pre-existing, compat ❌ modules.md).

## Decisions

- One owner module `runtime-js/src/internal/error-stack-hook.ts`; ADR-0450's accessor moves into it (ADR-0581).
- Realm `kIsNodeError` lives in `@riftydev/io/errors` (lowest tier holding Node error copies: io streams/events in #471/#482) (ADR-0581).
- Installed at the three realm seams (`installNodeRuntime`, `worker-entry.ts`, isolate `setUp`); a realm that has the slot keeps it (ADR-0581).
- Data property, not an accessor, until an offset script: Node's descriptor and identity; fallback rows are the price (ADR-0581).
- `fatal-report-reassigned-message` closes with this unit (its row is `throw-message-reassigned`) (ADR-0581).
