---
area: distribution
status: draft
title: Isolate host — a finished call's request stays reachable in its worker until later calls
created: 2026-12-06
why: An idle worker's RSS — what the next call's ceiling base (ADR-0563 §5) and the 256 MiB retire line read — includes the last finished call's request, held by the worker past that call's end.
user_story: As a service sending one large script (or args) then small calls, I want the worker to hold nothing of a call once it has ended, but today its request stays in the worker's heap until later calls run, counted in the next call's base and the retire read.
sources: [ADR-0563]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/src/child/bridge.ts]
---

## Context

Finding (cross-review of PR #533). Reproduced 2026-12-06, linux-x64 WSL2, Node v24.16.0, isolated-vm 7.0.2, PR #533 head:
real worker (`dist/child.js`) with `--expose-gc` and a preload that on a signal runs `gc()` twice and logs `heapUsed`.

| moment | heapUsed after 2 × `gc()` |
|---|---|
| call 1 (`code` = `console.log(1)//` + 96 MiB) has left (`gone:1`) | 107.9 MiB |
| 3 s later, idle | 107.9 MiB |
| after 5 small calls ran and left | 12.3 MiB |

A heap snapshot (112 Mi two-byte comment, same head) showed the retention chain: `request.code` ← `run()` context ←
closures `flush` / `gone` / `report` / `refuse` ← `previous` ← bridge `hooks` `write` / `fire` ← isolated-vm Global handles.
Not an unbounded leak: later calls release it. Open: which closure keeps `previous` alive past the call's end, and whether
the same chain holds a sandbox run's state. Possibly related: `isolate-host-worker-retires-after-each-template-run.md`
(workers 1–28 MiB over the retire line after template runs).

## Challenge

challenge: 2026-12-06 — finding capture; no premise critic (README §Challenge)
