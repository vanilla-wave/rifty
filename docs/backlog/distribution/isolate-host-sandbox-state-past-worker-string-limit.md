---
area: distribution
status: draft
title: A sandbox state past ~384 MiB loses its worker (retryable LOST) instead of a named refusal
created: 2026-11-29
why: Once the consumer's stdin writes are bytes (PR #489), the worker is the next ceiling: a large state ends `ERR_ISOLATE_HOST_WORKER_LOST`, a code that invites a retry that fails the same way, and `maxFsBytes` has no upper bound to refuse it up front.
sources: [ADR-0563, ADR-0568, PR-489-external-review]
code: [packages/isolate-host/src/child/main.ts, packages/isolate-host/src/pool.ts, packages/isolate-host/src/sandbox.ts]
---

## Context

Finding of the outside review of PR #489, round 1 (2026-11-29, linux-x64, Node v24.16.0,
head 8175fc652). Reported by the reviewer, not reproduced in the session that filed this:

| state(s) at once | outcome |
|---|---|
| 1 × 410 MiB | `ERR_ISOLATE_HOST_WORKER_LOST … (code 1, signal null)`: an uncaught throw, not a kill (both sides kill with SIGKILL); LOST comes only after the one rerun, and its `code 1` is the solo rerun's exit (the first worker's is not reported) |
| 4 × 380 MiB | the shared worker is lost; the four solo reruns succeed |

Checked in the filing session (Node v24.16.0, linux-x64): `buffer.constants.MAX_STRING_LENGTH`
is 536 870 888 and `'x'.repeat(536870889)` throws `RangeError: Invalid string length`. A
state's base64 reaches that at ~384 MiB raw, less the rest of the request line (`code`,
`path`, `args`, JSON) (380 MiB → 531 278 508 chars, under; 410 MiB →
573 221 548, over). The worker joins each request line into one string before `JSON.parse`
(`child/main.ts`, `pending.join('')`), so a request past it cannot be read.

Not confirmed:
- that the worker's exit code 1 is that `RangeError` (worker stderr is `'ignore'`);
- why 4 × 380 MiB loses the shared worker although each line is under the limit (the
  worker's memory, its RSS ceiling, or something else);
- the bound on macOS.

Reachable through the public API: `createSandbox({ maxFsBytes })` takes any size, and the
default `memoryLimitMb` over a template grows with the cap (README §Sandbox template); without
one the caller raises `memoryLimitMb`, which has no upper bound either. The
caller sees the retryable LOST code, never a name for "state too large".

Related, not the same: `distribution/isolate-host-binary-request-frame` (a byte frame for the
state would drop the base64 string on both sides).

Owner: distribution (isolate host). Trigger: a consumer with a state past ~300 MiB, or the
next ADR-0563 wire change.

## Question

What is the largest state a run can carry, and where is it refused by name: up front
(`maxFsBytes` bounded, `ERR_OUT_OF_RANGE` at `createSandbox`), at placement, or by a wire
that carries the state without one string (the byte frame above)? First confirm the
worker's cause of death at 1 × 410 MiB and at 4 × 380 MiB.

## Challenge

challenge: 2026-11-29 — none yet (factual capture)
