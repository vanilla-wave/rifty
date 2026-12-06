# ADR 0585: Test-oracle ratchet: machine-dependent verdicts pinned, only shrink

Status: Accepted
Date: 2026-12

> TL;DR: `check:test-oracles` (static stage) refuses new sleeps-as-sync, clock/RSS/heap amounts asserted without a stated ≥2× margin, retries, and accepted-outcome lists without a Node invariant in tests; today's are pinned by rule + test title + canonical code, may only shrink against the origin/main merge-base, judged by the base's own detectors.

## Context

Window 2026-11-14..12-05: 38 red attempts / 103 h were oracles reading time, RSS or heap at a random moment (34 in isolate-host); a freshly merged flaky test hit every PR for 1–3 days; fixes by a bigger budget or a wider outcome list came back 3 of 3. Nothing kept such oracles out of new tests.

## Decision

- AST, not grep: one TypeScript program (no lib, no type check) over test files and the helpers they import by relative path (other modules reached by relative imports read for definitions only); identifiers resolved through imports, aliases, re-exports and `const` bindings; constants folded. Fake timers: what `useFakeTimers` fakes (its `toFake`, else vitest 2's default: timers and `Date`, not `performance`) or `clock.install` (all), set in the file, an enclosing `describe`/`it` before the node or their `before*` hooks, cleared by `useRealTimers`; a host timer under a fake `setTimeout`, and a verdict whose every clock is fake, are not the machine's.
- `sleep`: an awaited timer ≥ 20 ms outside a poll loop (one whose exit reads the world, not only what the loop itself writes) — direct, held in a `const`, `timers/promises`, `waitForTimeout`, a helper that waits, a rejecting timer whose rejection becomes the outcome; a loop exiting on the clock alone. 20 ms: below it 200 of 513 awaited timers are a loop turn (0–1 ms) or a drain of same-loop work (5–19 ms); lowering to 2 ms adds 106 pins.
- `reading`: abstract value per expression — clock *stamp* (order only) vs *quantity* (duration = stamp − stamp, memory). A quantity against anything, a stamp against a number or a shifted stamp (`now < start + 100`), reaching `expect`/`if … throw` (directly or through a `const`: boolean or deadline) needs `// physical: observed <n>, margin <k>× (<ref>)`; the check computes bound/observed from the constant bound (≥ 2, observed > 0); equality or a non-constant bound has none to state. Pass: a poll's own deadline (`if (now > end) throw` in a loop re-testing the world: how a wait on a condition ends), `t0 ≤ mtime ≤ t1`, `marker-${Date.now()}`, a floor on a duration (load only lengthens it: a timer fires no earlier than asked), a quantity asserted positive. Observed and reference are the author's claim, read in review.
- `retry`: a loop whose `try` re-runs code the loop does not vary (a loop stopping at the first success varies only its attempt count), self-call from `catch`/`.catch`/`.then(_, f)` (a handler or the function itself), `toPass`, a polled or `waitFor` callback that acts (itself or through a helper), per-test `retry`/`retries` (inline, quoted or a `const` object).
- `race`: an any-of list (literal or a `const`, imported too) over a non-literal value, without `// invariant: … parity: <test file>`. Gated as the others. Cost: an enumeration of valid static values is the same syntax (4 of today's 12 pins); neither an `await`-taint nor an async-test filter separates them (both drop real races observed in sync helpers: `[originalPaths, []]`, PNG `colorType`), so a new enumeration carries the annotation citing the test that fixes the domain. Not seen: outcome branching (8d9762982's widening), a regex alternation (`toMatch(/a|b/)`).
- Pins: key = rule + test title + canonical code (TS printer: formatting, comments, trailing commas ignored); the file only groups. Exact match. A rename/move/split keeps keys (re-record with `--write`); editing the line, its delay, or the test title makes a new key. Loops and self-retrying functions are keyed by a hash of their whole text and the constants they read. Against the merge-base pin list nothing may be added: the base's own detectors (`test-oracles*.mjs` from git) run on the PR's tree and may find no more than the base pins, so a detector change re-records only what was already there (printed), and a narrowed detector admits nothing new.

## Consequences

- 385 pins = the determinism conversion scope (sleep 323, reading 39, retry 11, race 12).
- Not seen: guest code in strings, product-enforced limits a test only configures (sandbox memory sweeps), helpers imported from packages, tight deadlines that reject, the timer bound to another name (`const later = setTimeout`), `promisify(setTimeout)`, `node:assert` verdicts, non-Playwright actions in a poll, runner-level `retries` in `playwright*.config.ts` (CI reruns every e2e twice: not a test's own retry).
- ~11–16 s in the static stage; ~2× when the PR changes the check itself (the base's detectors run too).
- The base pin list is read at the path the base names (its own `PINS`); unreadable while the base has the check → red. No base check → the first PR, nothing to shrink from.
