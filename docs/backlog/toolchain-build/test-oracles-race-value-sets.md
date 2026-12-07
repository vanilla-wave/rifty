---
area: toolchain-build
status: draft
title: check:test-oracles' `race` report cannot tell a static value set from a race, nor see an outcome table held in data
created: 2026-12-07
why: after map unit 14's fixes the report's rows are 10 any-of value sets that are no races plus one race, so its count says nothing about declared races; a new race written as a data table is not reported at all
epic: ci-throughput-5x
sources: [docs/backlog/epics/ci-throughput-5x/map.md, docs/adr/toolchain-build/0585-test-oracle-ratchet-machine-dependent-verdicts-pinned-only-shrink.md, https://github.com/rifty-labs/rifty/pull/635]
code: [tools/checks/test-oracles-detect.mjs, tools/checks/test-oracles.mjs]
---

## Context

The `race` rule (`test-oracles-detect.mjs`, `expects`) reports an `expect([...]).toContain(x)` /
`toContainEqual` / `a === v1 || a === v2` without `// invariant: … parity: <test file>`. It is
reported only, never red (testing.md §Machine-dependent oracles; the header itself says "a static
enumeration of valid values is the same syntax").

`node tools/checks/test-oracles.mjs` on `t3/determined-outcomes` (merge-base with main `1f4e313a7`,
2026-12-07; this branch took the git and install-stamp rows) reports 11 rows:

- `packages/isolate-host/tests/pool-faults.test.ts:191` `['timeout', 'memory']`: a race, owned by
  #633.
- 10 rows that hold no timing race. Each is a set of values a fixture or fault case may validly
  give (map.md unit 14: "static value lists"). Three are allowed-state sets under injected faults
  (`playground-archive-integration.contract.test.ts:738/742` `[originalPaths, []]`;
  `playground-legacy-catalog-migration.fault.test.ts:2424` phase `source-cleanup | adopted`). The
  other 7 are value enumerations:
  - `playground-project-plan.test.ts:221`
  - `presets.test.ts:455`
  - `isolate-host fs-streams.test.ts:260/285`
  - `esbuild-upstream-twin.spec.ts:176`
  - `terminal-visual-regression.spec.ts:39`
  - `sass-compat-matrix.contract.test.ts:41`

Not seen at all (no row; this branch names it in the header's "Not seen"): outcome tables held in
data and compared by a harness. Examples are `node-streams-differential.test.ts` `RACES`, `nodeRaces`
(removed on this branch) and `nodeFileRacy` (removed by #635, open) in
`tests/browser-unit/fixtures/node-file-programs.ts`. The program's count of rows it misses (manager,
2026-12-07): 7. On this branch the data tables that remain are `RACES` `write-close`, `read-vs-timer` and
`win-4`, and `NODE_RACE_ROWS` in `packages/isolate-host/tests/streams-scenario.ts`, which holds
`read-vs-timer` again for the browser hosts. Each holds live Node's own variance, with rifty's
outcome pinned (`RACES`: `rifty: { outcome, owner }`; `NODE_RACE_ROWS`: the guest's pin).

Open question: how the rule tells a value set from a race, and whether it should see a data
table (detector logic; no form chosen). Until then the report's count is not the number of declared
races. Owner: toolchain-build. Trigger: the next change to the `race` rule, or a unit that counts
declared races from it.

Dedup: no match in `docs/backlog` (`test-oracles-intent-only-machinery` asks which machinery catches
only deliberate evasions; `test-oracles-guest-timer-distance` covers timer distances in guest
programs), in the epic map, `traps.md` or ADR §Declined concepts (grep `test-oracles`, `race`,
2026-12-07).
