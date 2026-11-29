---
area: runtime-js
status: draft
title: On browser hosts an AbortSignal aborted without a reason carries the browser's DOMException message, not Node's "This operation was aborted"
created: 2026-11-29
why: a guest reading `signal.reason.message` (or an `AbortError`'s `cause.message`) after `abort()`/`AbortSignal.abort()` sees the browser's text
sources: [PR-472, docs/backlog/runtime-js/stream-core-abort-listeners-host-event-target.md, docs/adr/distribution/0579-isolate-guest-eventtarget-event-customevent-abortcontroller-and-abortsignal-are-node-v24-16-0-s-event-target-js-and-abort-controller-js.md]
code: [tools/node-parity-runner/cases/fs/file-signal.case.ts, tests/browser-unit/fixtures/node-file-programs.ts, tests/browser-unit/fixtures/node-file-pins.json]
---

## Context

Observed 2026-11-29 on PR #472: `npx playwright test --config playwright.no-coi.config.ts
tests/no-coi/node-file-parity.spec.ts`, row `fs-file-signal` (`fs.readFile(p, { signal:
AbortSignal.abort() }, cb)`, the error's `cause.message`):

| host | default reason `message` |
|---|---|
| Node v24.16.0 (`node -e "console.log(AbortSignal.abort().reason.message)"`; also `new AbortController().abort()`) | `This operation was aborted` |
| no-COI SDK, Chromium | `signal is aborted without reason` |
| no-COI SDK, Firefox (not a CI lane) | `The operation was aborted. ` |

`name` `AbortError` and the `AbortError` wrapping it equal Node's. Browser hosts use the browser's
own `AbortController`/`AbortSignal`/`DOMException`; the isolate guest has Node's (ADR-0579, equal)
and the in-process runner Node's. `fs/file-signal` prints a cause by its name (its header names this
item); the guard is the `node-file-parity` row `abort-signal-default-reason` (`AbortSignal.abort()`
and `abort()`'s reason message), pinned to the browser's text on no-COI SDK and COI Workbench (the
PR CI run of the pin is the Workbench measurement): it goes red when the message is Node's. Same root as
`runtime-js/stream-core-abort-listeners-host-event-target` (browser hosts' signal classes are the
host's); a hypothesis, unmeasured: its variant D (Node's classes as globals there) would close this
too. Compat: `fs.md` row `signal` (⚠️). No owner decided.

Same root, PR #494 CI (no-COI SDK and COI Workbench, Chromium): `new Proxy(new AbortController().signal, {})` passed as
`fs.promises.writeFile`'s `signal` — reading its `aborted` through the Proxy throws `TypeError:
Illegal invocation` (the host's native getter, brand-checked); Node's `AbortSignal` is JS, the same
read works (`ok`).

## Question

- (open) Is the default reason's text a browser-host ceiling (compat ⚠️ row) or closed with the
  host-`EventTarget` unit's variant choice?

## Challenge

challenge: 2026-11-29 — none (finding capture; README §Challenge)
