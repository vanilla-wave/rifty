---
area: runtime-js
status: draft
title: Isolate host — a guest Error.prepareStackTrace runs at another moment of a fatal than in Node, so a status it sets can differ
created: 2026-11-30
why: "With an `Error.prepareStackTrace` that sets the status, exits or throws, 18 of 40 measured cells differ from Node: the status (`-e`, rejections) or the report (an `exit(6)` hook in a file, a throwing hook at a rejection, `-e` brackets). When each side runs the hook is not proven."
sources: [docs/public/compat/isolate-host.md, docs/backlog/distribution/reference/isolate-host-exit-differential.md]
code: [packages/isolate-guest/src/guest/entry.ts, packages/runtime-js/src/builtins/process-lifecycle-events.ts]
---

## Context

PR #486 review round 6, `late:hook:*` cells of `packages/isolate-host/tests/exit-differential-cells.ts`, 2026-11-30,
Node v24.16.0, linux-x64. `Error.prepareStackTrace = (e) => { <hook>; return String(e) }`, then a throw (top level, a
timer, a tick, an `'exit'` listener) or a rejection. A hook's `exitCode` at a throw in a file (`exec`) is Node's since
the round; the cells left (each pinned exactly; `main` the same in all but the two marked):

| hook | fatal, lane | Node | here |
|---|---|---|---|
| `process.exitCode = 0` / `7` | timer, tick, rejection, `-e` | 0 / 7 | 1 |
| the same | rejection, file | 0 / 7 | 1 |
| the same | top-level throw, an `'exit'` listener's throw, `-e` | 1, `Error: boom]` | 1, `[Error: boom]` |
| `process.exit(6)` | a timer, a tick, a top-level throw*, an `'exit'` listener's throw*, file | 6, stderr empty | 6, the report |
| `throw` | a rejection, both lanes | 1, the report | 1, the host's «cannot be copied» report |

\* `main` exits 1 there.

Cause of rows 1–2 read, not proven: something formats the stack before `beginFatal` (`process-lifecycle-events.ts`) writes 1 —
the report of an `-e` entry, isolated-vm's copy of a rejection's reason. Rows 3–5: cause not read. Nothing waits on it. Owner: runtime-js (process lifecycle). Trigger: a program whose
`prepareStackTrace` sets the status, or the next change to the fatal report.

Dedup 2026-11-30: `docs/backlog` for `prepareStackTrace` (`isolate-error-stack-runtime-frames`: frames;
`cjs-module-callsite-eval-shape`: call sites) and «fatal report»; `docs/process/traps.md`; `docs/adr/README.md`
§Declined concepts — no item on the hook's moment.

## Challenge

challenge: 2026-11-30 — finding capture; no premise critic (README §Challenge)
