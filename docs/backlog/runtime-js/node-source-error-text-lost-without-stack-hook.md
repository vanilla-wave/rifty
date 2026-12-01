---
area: runtime-js
status: draft
title: "With no function in `Error.prepareStackTrace`, console.log and the fatal print of Node-source errors lose the message text"
created: 2026-11-30
why: Node's own `internal/errors` defines `message` after `super()`; V8's own stack format then prints the bare class name, and rifty's inspect, console.log and fatal print show that stack, so the text of `node:events` errors is lost where Node prints it, and the stream core (8c) throws the same codes
sources: [docs/adr/runtime-js/0580-node-events-is-node-v24-16-0-s-lib-events-js-generated-with-keepnames-on-every-host.md, docs/public/compat/modules.md, "probe 2026-11-30, PR #482"]
code: [packages/runtime-js/src/repl/inspect.ts, packages/io/src/events/generated/node-events.js, packages/runtime-js/src/builtins/fatal-report.ts]
---

## Context

State: the guest deleted or replaced `Error.prepareStackTrace` (no function in the slot at the
stack's first read). Node's default keeps formatting; on rifty's guest realms V8's own format runs
with the message as of construction (ADR-0581).

Affected: the codes of the generated `internal/errors` whose message is a function (Node calls
`super()` bare, then defines `message`): `ERR_INTERNAL_ASSERTION`, `ERR_INVALID_ARG_TYPE`,
`ERR_INVALID_ARG_VALUE`, `ERR_OUT_OF_RANGE`, `ERR_SOCKET_BAD_PORT`, `ERR_UNHANDLED_ERROR`. A
string message (`ERR_INVALID_THIS`, `ERR_UNKNOWN_SIGNAL`) goes to `super()`: kept, by code reading.

Measured 2026-11-30, `delete Error.prepareStackTrace` first; `on('x', 1)` / `setMaxListeners(-1)` /
`emit('error', 'str')`; rifty = PR #482 at 77d00929d, main = `0e6fe48a7`. Isolate (`runCode`),
Workbench (dev server, kernel child), no-COI SDK (dev server):

| | Node v24.16.0 | PR #482, isolate | Workbench, SDK | main, all three hosts |
|---|---|---|---|---|
| `err.message`, `err.code`, `String(err)` | full, `Name [CODE]: message` | = Node | = Node | the first two do not throw; `emit`: `Error: Unhandled 'error' event: str`, no `code` |
| `err.stack` head | `Name [CODE]: message` | `TypeError` / `RangeError` / `Error` | same | `emit`: `Error: Unhandled 'error' event: str` |
| `util.inspect(err)` | stack, `{ code, … }` | bare name + frames: no message, no `code` | same | `emit`: message + frames |
| `console.log(err)` | as `inspect` | as its `inspect`, all three errors | as its `inspect`, the `emit` error | as its `inspect`, the `emit` error |
| fatal print, uncaught | stack, `{ code, … }` | bare name + frames + `{ code, … }`: no message | bare name + frames: no message, no `code` | first two: exit 0; `emit`: message + frames |

- Loss against main: `emit('error', 'str')` printed its text in the log and the fatal print there; so did
  `addAbortListener(null, f)` (isolate): `.stack`, `inspect`, fatal print `TypeError: The "signal" argument
  must be an instance of AbortSignal. Received null` on main, bare `TypeError` here (`String(err)` is Node's).
- Workbench/SDK print no `{ code }` in the fatal print with a function in the slot either (pin
  `error-with-props`, `tests/browser-unit/fixtures/node-file-pins.json`; owner
  `runtime-js/fatal-report-node-shape`): not part of this loss.
- Not run: production builds; in-process; `console.log` of the first two errors on Workbench/SDK;
  the three codes no probe threw (`ERR_INTERNAL_ASSERTION`, `ERR_INVALID_ARG_VALUE`,
  `ERR_SOCKET_BAD_PORT`); the other ways to empty the slot
  (`stack-node-errors-*` pins hold their `.stack` heads only).

Exposure: the stream core (`runtime-js/stream-core-node-sources`, 8c) throws from these codes.

Dedup: `node-error-code-label` (rifty's hand-built errors), `fatal-report-node-shape` (report shape),
`format-inspect-proxy-traps`, `inspect-default-format-gaps` — none holds this state.

## Question

Does rifty print the text in this state, and where? Candidate (manager, 2026-11-30; not a design,
not probed): rifty's own display paths — `util.inspect` of an error, `console.log`, the fatal print —
take the header from the error's `name`/`message` when the stack's first line lacks the message;
`.stack` itself stays declared. Settled below: Node's inspect omits the message there, so this candidate
is not adopted as stated.

Decided before 8c wires the core (manager, 2026-11-30). PR #482 ships it declared: the manager's
decision, reversible; no machinery there.

Settled 2026-12-01 (manager), Node v24.16.0, `node p.cjs`:

```js
const util = require('util');
const mk = () => Object.assign(new TypeError('the text'), { code: 'ERR_X' });
let e = mk(); e.stack = 'TypeError\n    at f (file.js:1:1)'; console.log(util.inspect(e));
e = mk(); e.stack = 'TypeError'; console.log(util.inspect(e));
```

prints `TypeError\n    at f (file.js:1:1) {\n  code: 'ERR_X'\n}` and `[TypeError] { code: 'ERR_X' }`: Node's
inspect shows a stack whose first line lacks the message as it is, without the message. So the candidate
above (the header from `name`/`message`) would print text Node omits for a guest's own edited `stack`:
not adopted as stated. Node itself, in the state of this item (`delete Error.prepareStackTrace`, then a
class that defines `message` after `super()`), prints `Name [TypeError]: text` — its stack is formatted
at first read; rifty's realms take V8's header as of construction.

Decision for 8c-i (`runtime-js/stream-core-node-sources-isolate`; manager, 2026-12-01, reversible): the
isolate wiring ships this declared, as PR #482 did, its rows pinned beside Node's lines with this item as
owner; the text stays in `err.message` and `String(err)`. Reason: the state needs a guest that empties
the slot (whether a carrier or office-library program does is not measured), and no route is measured for
rifty's display paths — `util.inspect`, `console.log`, the fatal print; ADR-0581 measured the routes for
`.stack`'s own header with no function in the slot (`header-routes.js`) and chose none that restores it.
8c-b re-reads it for browser hosts. Open after this: the Question above without its candidate — a route
for the display paths that prints nothing Node omits.

## Challenge

challenge: 2026-11-30 — finding capture; no premise critic (README §Challenge)
