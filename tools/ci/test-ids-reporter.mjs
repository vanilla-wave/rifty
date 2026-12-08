// Playwright reporter loaded through PW_TEST_REPORTER by run-shard.mjs (no config edits):
// writes $RIFTY_TEST_IDS_OUT = { listed, tests: [{ id, unit, start, end, status, duration, timeout }] }.
// --list mode fills `listed` only; a run fills both (`listed` = after --test-list).
import { writeFileSync } from 'node:fs';
import { relative, sep } from 'node:path';

/** `[project] › file` — the unit a shard plan assigns, and a valid `--test-list` line. */
export function testUnit(rootDir, test) {
  const project = test.titlePath()[1];
  return `[${project}] › ${relative(rootDir, test.location.file).split(sep).join('/')}`;
}

/** Unique per test (Playwright refuses duplicate titles in one file and project). */
export function testId(rootDir, test) {
  return [testUnit(rootDir, test), ...test.titlePath().slice(3)].join(' › ');
}

/**
 * Passed attempts that ran longer than their own timeout: a sync body or tail gave Playwright's
 * timer no turn (trap timeout-cannot-fire). `timeout` is `test.timeout` at the attempt's end — the
 * bound that applied to it (`test.setTimeout`, `test.slow()`); 0 = none. Notices only, for now
 * (backlog passed-past-own-timeout-detector): one line each.
 */
export function pastTimeoutNotices(lane, spec, tests) {
  const s = (ms) => `${(ms / 1000).toFixed(1)} s`;
  return tests
    .filter((t) => t.status === 'passed' && t.timeout > 0 && t.duration > t.timeout)
    .map(
      (t) =>
        `::notice title=passed past its own timeout::${lane} ${spec}: ${t.id} passed in ${s(t.duration)}, its timeout ${s(t.timeout)} — the timeout could not fire`,
    );
}

export default class TestIdsReporter {
  #rootDir = '';
  #listed = [];
  #tests = [];
  #started = new Map();

  printsToStdio() {
    return false;
  }

  onBegin(config, suite) {
    this.#rootDir = config.rootDir;
    this.#listed = suite.allTests().map((test) => testId(this.#rootDir, test));
  }

  // Runner wall clock (Date.now), the clock the Vite dep-optimize log uses; result.startTime
  // is Playwright's monotonic-derived time and drifts from it.
  onTestBegin(test, result) {
    this.#started.set(result, Date.now());
  }

  onTestEnd(test, result) {
    // One entry per attempt: a retried test shows every attempt (the gate dedupes by id).
    this.#tests.push({
      id: testId(this.#rootDir, test),
      unit: testUnit(this.#rootDir, test),
      start: this.#started.get(result) ?? Date.now(),
      end: Date.now(),
      status: result.status,
      duration: result.duration,
      timeout: test.timeout,
    });
  }

  onEnd() {
    const out = process.env.RIFTY_TEST_IDS_OUT;
    if (!out) throw new Error('test-ids-reporter: RIFTY_TEST_IDS_OUT is not set');
    writeFileSync(out, `${JSON.stringify({ listed: this.#listed, tests: this.#tests })}\n`);
  }
}
