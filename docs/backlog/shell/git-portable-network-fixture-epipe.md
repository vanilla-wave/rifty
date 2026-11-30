---
area: shell
status: draft
title: The git-portable-network test's CGI bridge leaves a `write EPIPE` on `git http-backend`'s stdin unhandled, which fails a run whose tests all passed
created: 2026-11-30
why: CI runs of two unrelated PRs (#400, #500) went red on it with every test passing; nobody owns it yet.
sources: ["https://github.com/vanilla-wave/rifty/actions/runs/46326017682/job/141545945809", "https://github.com/vanilla-wave/rifty/pull/500", docs/backlog/runtime-js/reference/pr-400-final-green.json]
code: [packages/shell/tests/git-portable-network.integration.test.ts]
---

## Context

PR #500 at `74a41924a`, job `unit-and-conformance (run)` (first link, 2026-11-30): 930 test files and
13 085 tests passed, 18 skipped, then Vitest «caught 1 unhandled error during the test run»:

```
Uncaught Exception  Error: write EPIPE
  afterWriteDispatched node:internal/stream_base_commons:159:15
  … Socket.Writable.end … Socket.end node:net:796:31
  IncomingMessage.<anonymous> packages/shell/tests/git-portable-network.integration.test.ts:77:17
Serialized Error: { errno: -32, code: 'EPIPE', syscall: 'write' }
```

Vitest names the latest test that might have caused it: «keeps pull and clone worktrees atomic when
a fetched tree contains a reserved claim» (a guess by its own wording).

Line 77 is `cgi.stdin.end(body)` in `startGitServer`; the file has an `error` listener on the child
(`cgi.on('error')`, line 109), none on `cgi.stdin`. The same line is on main (`0e6fe48a7`); #500
does not change the file or `packages/shell`.

Seen before: PR #400, 2026-11-17, head `d262c6c48`, job 134296061111 — the same error at the same
`:77:17`; its record (`pr-400-final-green.json`) also names the missing `cgi.stdin` error sink and
three isolated local passes.

A possible mechanism, probed apart from the test by a throwaway script (`spawn('git',
['http-backend'])`, `stdin.end(Buffer.alloc(n))`; Node 24.16.0, git 2.43.0, Linux x64; `git http-backend` over
a missing `GIT_PROJECT_ROOT`, so it ends without reading its input; stdin **with** an `error`
listener, 50 runs each): a 1 000 000-byte body → `EPIPE` 50 / 50, a 200-byte body → 0 / 50. Without
a listener that event is an uncaught exception. The CI request's body size is unknown, so this does
not show it is what happened there.

Not established: why the backend closed its input in the CI run, and which request it was. Not
reproduced on main or locally; two occurrences known.

## Question

Is an early-closed stdin here an expected end of the CGI request (the response is the outcome, the
write error is not a test failure), or the sign of a backend that failed and whose response the test
should then fail on? Owner: none yet. Trigger: the next red run with this error, or a change to this
fixture. Meanwhile (manager, 2026-11-30): a PR that meets it reruns the failed job and cites this item.
