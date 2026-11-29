# long-running fixtures

Byte copies of PR #496's `packages/isolate-host/tests/fixtures/streams-scenario/` programs
`g-child-stdio.cjs`, `g-http.cjs`, `g-net-server.cjs` (sha256 prefixes `3dffd9e93f28caa7`,
`c474b3ce4bd4e96b`, `04c496147e3a2ea2`, taken 2026-11-29 from that author's worktree, not yet
pushed). Each runs seconds of its own timed rows: the `longRunning` RED-before / green-after
cases in `src/case-bounds.test.ts`. Delete this directory when #496 lands and its
`consumer-guards.test.ts` runs them marked `longRunning`; point the test there.
