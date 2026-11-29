---
area: runtime-js
status: draft
title: "`process` carries none of Node's bootstrap `'newListener'`/`'removeListener'` listeners, so `process.eventNames()` and their listener counts differ"
created: 2026-11-29
why: "A program reading `process.eventNames()`, `process.listenerCount('newListener')` or `process.listeners('removeListener')` (leak checkers, test runners asserting a clean `process`) sees an empty list where Node shows its bootstrap listeners"
sources: ["PR #482 outside review round 1 (nit 13, manager-relayed, 2026-11-29)"]
code: [packages/runtime-js/src/builtins/process.ts]
---

## Context

Seen in passing by PR #482's review (unit E, `node:events` as Node's file); not unit E's — the
emitter is Node's, the listeners Node's bootstrap installs on `process` are absent. No match in
`docs/backlog/`, `docs/process/traps.md`, `docs/adr/README.md` §Declined (grep `eventNames`,
`newListener`, `startListeningIfSignal`).

Probe 2026-11-29, `node -e` vs isolate `runCode` (head of PR #482):

```
$ node -e "console.log(JSON.stringify(process.eventNames()), process.listeners('newListener').map(f=>f.name), process.listeners('removeListener').map(f=>f.name), process.listenerCount('warning'))"
v24.16.0: ["newListener","removeListener","warning"] [ '', 'startListeningIfSignal' ] [ '', 'stopListeningIfSignal' ] 1
isolate:  ["warning"]                                [] []                              1
```

Node's `startListeningIfSignal`/`stopListeningIfSignal` (`lib/internal/process/signal.js`, wired at
bootstrap) start a native signal watcher when a signal name gets its first listener; the anonymous
one per event is the `multipleResolves` tracker (`lib/internal/process/promises.js`,
`hasMultipleResolvesListener` in its source), not about signals: `process.on('multipleResolves')`
still fires in v24.16.0 (DEP0160 warning), and rifty has no such event. Related, not a duplicate:
`runtime-js/process-self-signal-listener`. Other hosts (Workbench, SDK, `node`
in-process kernel Worker) share `process.ts`: not measured.

## Question

Which of Node's bootstrap listeners can rifty install honestly: signal listeners have no native
watcher behind them in a browser (a listener that does nothing would be a stub; ADR/compat decides
whether an observable listener with Node's name is the faithful choice, or the list stays rifty's
with a compat ❌ row); and whether the deprecated `multipleResolves` event (and its tracker
listeners) is rifty's to have.
