# Map — isolate-host-guest-calls-host-functions

## Items

1. Acceptance carrier (not built at FIT) — `packages/isolate-host/tests/host-functions-acceptance.test.ts`:
   the User scenario over a real sandbox on a template holding pptxgenjs 4.0.1 (the template
   goal's artifact route), steps 2–7 as cases, committed RED with `it.fails` (main refuses the
   option: probe `main-today`). Parity cases run the same `main.js` in live Node v24.16.0 with the
   host module served by an in-process stand-in answering the same values (the host is the
   external boundary): stdout, stderr, exit code, `out.pptx` bytes (the template probe's masks),
   order of a call's settlement against `setTimeout`/`setImmediate`/`fs` callbacks, a run ending
   with a call pending, an uncaught host error. Fault cases: timeout, abort, destroy with a call
   pending (the function's signal aborted, its late result dropped), a hostile worker frame
   addressing a call (protocol violation), a lost worker after a call (the rerun rule).

Later units, hypotheses until the carrier's run hits them: an ADR (option name, guest module,
wire frames `call`/`result`/`abort`, the rerun rule, limits); worker + protocol; guest module;
consumer dispatch with the function's signal; README + compat rows.

## Open questions

- Research 2026-11-29 (`reference/research.md`): the menu with costs, the first step, questions В1–В5 for
  the user (В1–В3 are the three `owner: user` lines below, В4–В5 new) — discussion pending.
- Extending live-sandbox I8 «every argument and result of the sandbox API is a string, number,
  boolean, plain object/array or `Uint8Array`» to a function-valued run option, values staying
  plain (`signal` came in from the user's requirements 2026-11-24 §5, ADR-0568 Corrections) —
  owner: user (confirmation) — frontier 2026-11-29.
- A lost worker's rerun once a run has called the host (probe `rerun`, ADR-0563 §6) — owner: user —
  frontier 2026-11-29. Either answer corrects ADR-0563's «Its input is bytes, so §6's rerun stays
  idempotent» (Corrections 2026-11-22).
- Tier: `robust` proposed (goal Decisions) — owner: user (confirmation the manager asked for) —
  frontier 2026-11-29.
- The guest module's specifier or global: one no npm package or Node builtin can take — owner:
  agent — the ADR.
- The consumer function's signature (one argument vs positional; the `{ signal }` it gets) —
  owner: agent — the ADR.
- The codec keeps every value of the set exact (`NaN`, ±`Infinity`, `-0`, an `undefined`
  property, a sparse array) or refuses it loudly — owner: agent — the carrier's value cases.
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
- The pool fixes the rerun rule sits on landed (#488, #489, ADR-0563 Corrections 2026-11-29):
  the rule's ADR change starts from main's lost-worker path — owner: agent — the ADR.

## Out of scope

- Direct guest network, filtered or not (declined 2026-11-29, `docs/adr/README.md` §Declined
  concepts); installing packages at run time (declined the same day).
- The model-facing tool set over a sandbox (`epics/isolate-host-agent-tools`: it sits above the
  host and may pass functions through `run_node`; this goal sits below it).
- The host calling guest functions; streaming a call's result; host functions for custom
  embedders of `@riftydev/isolate-guest` (`HostFunctions` stays rifty's fixed bridge).
- `fetch` and `node:http`/`https` clients served by a consumer function (pptxgenjs's URL images
  use `https.get`): they stay loud (`NotImplementedError('isolate-host.fetch')`,
  `isolate-host.<module>.<member>`, compat ❌); web streams: draft
  `distribution/isolate-guest-web-streams`.
- A blocking host call (goal Decisions, §Simplicity).
- RPC transport; npm publication (`epics/isolate-host-npm-delivery`).
