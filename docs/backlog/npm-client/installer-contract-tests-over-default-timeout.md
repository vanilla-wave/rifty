---
area: npm-client
status: draft
title: Tests of `installer.contract.test.ts` run longer than their 5 s timeout and can time out when the runner is loaded
created: 2026-12-01
why: "on `main`'s CI six of them take 7.5–12.8 s under vitest's default 5000 ms and pass; beside a file that loaded the runner some timed out (PR #471, twice)"
sources: ["CI `unit-and-conformance (run)` jobs 142424787917, 142339171152 (main), 141434017534, 142446833990, 142468776824 (PR #471)", docs/process/traps.md]
code: [packages/npm-client/src/internal/shadow/installer.contract.test.ts]
---

## Context

Measured in CI logs, 2026-12-01 (`ubuntu-24.04`, vitest 2.1.9), tests `esbuild-wasm registry-twin fault
publication > [fault: quota-perm-fail / torn-state] keeps a '<ENOSPC|EACCES>' '<twin|facade|bin>' write loud
…`; the file sets no timeout for them, so the limit is vitest's default 5000 ms:

| run | the six tests (ms) | the file | result |
|---|---|---|---|
| main `0c56bb4d6` | 9234 7763 7638 9245 8183 7464 | 51.0 s | passed |
| main `a624dac7b` | 12839 9419 8954 10276 9756 9018 | 61.9 s | passed |
| PR #471 `c62cf0584`, 59 s beside its differential | 19741 21208 18331 7934 7264 7574 | 84.8 s | passed |
| PR #471 `8846056be` attempt 1, 89 s beside it | 20310 17735, then 4 timed out (5147–18699) | 96.8 s | 5 failed |
| the same head, attempt 2 | 35711, then 5 timed out (5005–32702) | 143.6 s | 6 failed, 20 skipped |

A fifth test of the file timed out in both attempts («refuses corrupt offline replay bytes…», 7016 and 13923 ms; 351 ms
at `c62cf0584`), right after those. The load of the PR #471 runs was that PR's own (fixed there,
review round 5, B1: it ran fifteen processes at once); the tests' distance from their limit is not.

vitest's limit is a `setTimeout` raced with the test's promise (`@vitest/runner` `withTimeout`): it fires
only when the test lets a timer run. That a test of 8–12 s passes is consistent with that; which of its
steps yields under load is not established. Trap `default-timeout-load-flake` names the class.

## Question

Why do they take 8 s (the work, or the harness), and which of the two is wrong, the duration or the limit?

## Challenge

challenge: 2026-12-01 — finding capture; no premise critic (README §Challenge)
