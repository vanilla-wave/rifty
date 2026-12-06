# ADR 0585: Test-oracle ratchet: machine-dependent verdicts pinned, only shrink

Status: Accepted
Date: 2026-12

> TL;DR: `check:test-oracles` (static stage) refuses new sleeps-as-sync, clock/RSS/heap amounts asserted without a stated ≥2× margin, and retries in tests; today's are pinned by rule + test title + canonical code, may only shrink against the origin/main merge-base. Accepted-outcome lists are reported, not gated.

## Context

Window 2026-11-14..12-05: 38 red attempts / 103 h were oracles reading time, RSS or heap at a random moment (34 in isolate-host); a freshly merged flaky test hit every PR for 1–3 days; fixes by a bigger budget or a wider outcome list came back 3 of 3. Nothing kept such oracles out of new tests.

## Decision

- AST, not grep: one TypeScript program (no lib, no type check) over test files and the helpers they import by relative path; identifiers resolved through imports, aliases and re-exports; constants folded.
- `sleep`: an awaited timer ≥ 20 ms outside a poll loop — direct, `timers/promises`, `waitForTimeout`, a helper that waits, a rejecting timer whose rejection becomes the outcome; a loop exiting on the clock alone. 20 ms: below it 200 of 513 awaited timers are a loop turn (0–1 ms) or a drain of same-loop work (5–19 ms); lowering to 2 ms adds 106 pins.
- `reading`: abstract value per expression — clock *stamp* (order only) vs *quantity* (duration = stamp − stamp, memory). A quantity against anything, or a stamp against a number, reaching `expect`/`if … throw` needs `// physical: observed <n>, margin <k>× (<ref>)`; the check computes the margin from the constant bound (k ≥ 2); equality or a non-constant bound has none to state. `t0 ≤ mtime ≤ t1` and `marker-${Date.now()}` pass.
- `retry`: a loop whose `try` re-runs code the loop does not vary, self-call from `catch`/`.catch`, `toPass`, a polled callback that acts, per-test `retry`/`retries`.
- `race` reported only: an any-of list over a run's outcome and an enumeration of valid static values are the same syntax (4 of the 12 sites today enumerate valid values), and the widening that came back (8d9762982) was outcome branching, which syntax cannot see. Gating would pin honest tests forever or miss the real shape.
- Pins: key = rule + test title + canonical code (TS printer: formatting, comments, trailing commas ignored); the file only groups. Exact match. A rename/move/split keeps keys (re-record with `--write`); editing the line, its delay, or the test title makes a new key. Against the merge-base pin list a key may only shrink; growth passes only when the PR changes a detector, and is printed.

## Consequences

- 376 pins = the determinism conversion scope (sleep 322, reading 44, retry 10); `race` 12 reported.
- Not seen: guest code in strings, product-enforced limits a test only configures (sandbox memory sweeps), helpers imported from packages, tight deadlines that reject.
- ~8 s in the static stage.
