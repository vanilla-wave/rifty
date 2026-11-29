# Map — isolate-host-guest-calls-host-functions

## Items

1. Acceptance carrier (not built at FIT) — `packages/isolate-host/tests/host-functions-acceptance.test.ts`:
   the User scenario over a real sandbox on a template holding pptxgenjs 4.0.1 (the template
   goal's artifact route), steps 2–8 as cases, committed RED with `it.fails` (main's `exec` refuses the
   option, its `runCode` ignores it: probe `main-today`). Parity cases run the same `main.js` in live Node v24.16.0 with the
   host module served by an in-process stand-in answering the same values (the host is the
   external boundary): stdout, stderr, exit code, `out.pptx` bytes (the template probe's masks),
   order of a call's settlement against `setTimeout`/`setImmediate`/`fs` callbacks, a run ending
   with a call pending, an uncaught host error. Fault cases: timeout, abort, destroy with a call
   pending (the function's signal aborted, its late result dropped), a hostile worker frame
   addressing a call (protocol violation), a worker lost after a call (not repeated, said so; also
   in a rerun) and before one (reruns), a run's own exhaustion after a call (`memory`), a neighbour's
   (delay only), a call after `process.exit()` (nothing starts), a late frame of a cancelled run.

Later units, hypotheses until the carrier's run hits them: an ADR (option name, guest module,
wire frames `call`/`result`, the not-repeated rule and its error code, limits); worker + protocol; guest module;
consumer dispatch with the function's signal; README + compat rows. Documents
the goal makes false, each corrected by the unit that does: ADR-0568 §1 (plain data only) and §3 («rerun
stays idempotent and applies unchanged»), its copy of I8, ADR-0563 §6 and Corrections 2026-11-22, the compat row and
`docs/public/trust-model.md` line that each lost call reruns once.

## Open questions

- The guest module's specifier or global: one no npm package or Node builtin can take — owner:
  agent — the ADR.
- The consumer function's signature (one argument vs positional; the `{ signal }` it gets) —
  owner: agent — the ADR.
- A refused call's form (a throw at the call or a rejected promise) — owner: agent — the ADR.
- The codec's edges I2 does not name (an `undefined` property, a sparse array, a symbol key): exact or
  refused loudly — owner: agent — the carrier's value cases.
- Limits: a call's encoded size each way, nesting depth, calls in flight per run, and their
  refusals — owner: agent — numbers measured at the carrier against the frame cap
  (`MAX_ERROR_TEXT`, the state frame's `maxFsBytes` precedent).
- Reading guest values: isolated-vm's copy runs guest getters (probe A2); the worker reads only
  what internal-slot checks admit, as the lifecycle probes' safe boundary — owner: agent — the
  carrier's hostile-value cases (getter, Proxy, replaced intrinsics).
- A host error's crossing: message and `code` only; isolated-vm alone drops `code`, keeps the
  host path in `stack` and leaves the host promise unhandled (probe A3) — owner: agent — carrier
  case «no host frame or path».
- The Node reference for a pending call (an outstanding libuv request: keeps the loop alive,
  settles in a later macrotask, `process.exit()` abandons it) — owner: agent — the carrier's
  parity cases.
- The result's bytes to the worker: base64 in a JSON line or raw bytes after the line. PR #504 (draft)
  builds the latter for a sandbox run's state (`bytes: N`, `RequestReader`); a result reuses that
  frame if it lands, else this goal's ADR decides — owner: agent — the ADR.
- Where a run with functions is placed so I8 holds (alone on its worker, or another way) and what it
  costs `runCode` and the pool's process count — owner: agent — the ADR, measured.
- A call's latency beside neighbours: calls of one worker share its stdin and main thread with the
  states of other runs (PR #500's table, not merged: up to ~370 ms of that thread per template
  `exec`) — unless placed alone on it; the consumer's one thread stays shared; the idle-worker probe does not show it — owner: agent — the carrier's measured row.
- A result's bytes against the isolate's memory limit and the worker's RSS ceiling — owner: agent —
  the carrier's large-value case.
- What counts as «started» when the worker dies with a call frame read, buffered or cut — owner:
  agent — the consumer's own record of the function it invoked (I6), never the worker's word; the
  carrier's kill-at-each-step case.
- The pool fixes the rerun rule sits on landed (#488, #489, ADR-0563 Corrections 2026-11-29):
  the rule's ADR change starts from main's lost-worker path — owner: agent — the ADR.

## Out of scope

- Direct guest network, filtered or not (declined 2026-11-29, `docs/adr/README.md` §Declined
  concepts); installing packages at run time (declined the same day).
- The model-facing tool set over a sandbox (`epics/isolate-host-agent-tools`: it sits above the
  host and may pass functions through `run_node`; this goal sits below it).
- The host calling guest functions; streaming a call's result; host functions for custom
  embedders of `@riftydev/isolate-guest` (`HostFunctions` stays rifty's fixed bridge).
- Different abilities per template/image, and an orchestrating host (the user's В1 caveat: later).
- Events from the host into a running guest; a guest that outlives its request (the user's В5).
- Schemas and model-facing descriptions of functions (`distribution/reference/isolate-host-agent-tools-hypotheses.md` H9); a guest
  cancelling its own call (an `AbortSignal` argument is I2's `TypeError`).
- `fetch` and `node:http`/`https` clients served by a consumer function (pptxgenjs's URL images
  use `https.get`): they stay loud (`NotImplementedError('isolate-host.fetch')`,
  `isolate-host.<module>.<member>`, compat ❌); web streams: draft
  `distribution/isolate-guest-web-streams`.
- A blocking host call (goal Decisions, §Simplicity): the guest module has no such member.
- RPC transport; npm publication (`epics/isolate-host-npm-delivery`).
