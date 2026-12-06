---
area: toolchain-build
status: draft
title: Which of check:test-oracles' data-flow machinery catches only deliberate evasions?
created: 2026-12-06
why: the detector doubled under 20 review rounds, rounds 14–20 mostly answering deliberate evasions its stated threat model excludes — machinery the contract may be deliverable without (AGENTS.md §Simplicity)
epic: ci-throughput-5x
sources: [PR #534, docs/adr/toolchain-build/0585-test-oracle-ratchet-machine-dependent-verdicts-pinned-only-shrink.md, "thread mcp:5b8b2a49-70e1-4a19-9f16-44b7ff94b412 (round table)"]
code: [tools/checks/test-oracles.mjs, tools/checks/test-oracles-ast.mjs, tools/checks/test-oracles-detect.mjs, tools/checks/test-oracles-keys.mjs, tools/checks/test-oracles-loops.mjs, tools/checks/test-oracles-readings.mjs, tools/checks/test-oracles-fake.mjs]
---

## Question

Of `check:test-oracles`' data-flow machinery — derivation through helpers and call sites,
sampler windows, stamp intervals, alias tracking — which parts catch a careless or lazy
violation that exists in the repo or its history, and which catch only an intentional one?
The second kind is machinery the contract is deliverable without.

## Context

ADR-0585 §Known limits states the threat model: "it stops accidental and lazy violations, not
a deliberate one", with review of the diff as the second line. Under #534's 20 review rounds the
detector source grew from 1588 to 3006 lines (tests 321 → 1358; manager's count, 2026-12-06;
today's 3006 = the seven `tools/checks/test-oracles*.mjs`), most of rounds 14–20 answering
deliberate evasions (moved cancels, late samplers, aliases, self-cancelling callbacks, moved
stamps, literal encodings, shared-helper machinery — ADR-0585's own list).

Evidence to settle it: #534's commit list and the round table in thread
mcp:5b8b2a49-70e1-4a19-9f16-44b7ff94b412, against the pins and the violations found on main and
in its history. Not here: trimming the detector — that follows the answer.

Dedup: no match in `docs/backlog`, the epic map, `traps.md` or ADR §Declined concepts
(grep `test-oracles`, 2026-12-06).
