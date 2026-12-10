---
area: runtime-js
status: draft
title: rifty's `process` lists its own keys in another order than Node's and has no `_rawDebug`
created: 2026-12-10
why: code that walks `process`'s own keys meets a different first member than in Node — the isolate guest's `structuredClone(process)` names another function in its `DataCloneError`
sources: [packages/isolate-host/tests/structured-clone-pins.json, docs/adr/distribution/0598-isolate-guest-structuredclone-is-a-js-port-of-v8-s-valueserializer-and-node-s-message-serialize.md]
code: [packages/runtime-js/src/builtins/process.ts, packages/runtime-js/src/builtins/events.ts, packages/runtime-js/src/builtins/process-warnings.ts]
---

## Context

Found 2026-12-10 by PR `t3/isolate-structured-clone` (matrix rows `value/process/*`, pinned, ADR-0598).

| call | Node v24.16.0 (`node -e`) | rifty isolate guest (`runCode`) |
|---|---|---|
| `Reflect.ownKeys(process).slice(0, 6)` | `version,versions,arch,platform,release,_rawDebug` | `_events,_eventsCount,_maxListeners,pid,ppid,argv` |
| `typeof process._rawDebug` | `'function'` | `'undefined'` (absent, no loud throw) |
| `structuredClone(process)` | `DataCloneError: function _rawDebug(...args) { … } could not be cloned.` | `DataCloneError: function onWarning(input2) { … } could not be cloned.` |

Browser hosts' `process` (same `process.ts`) not measured. Related, different: extra non-IPC members
(`process-non-ipc-member-over-export`); the contents of `_events`, where `onWarning` sits
(`process-bootstrap-listeners`).

## Question

Does rifty's `process` take Node's own-key order (and `_rawDebug`, real or a loud throw), and which
readers besides `structuredClone` observe the order (`Object.keys(process)`, `util.inspect(process)`)?
