// Vitest setup (every project's `setupFiles`): the test file's longest event-loop gap in its
// worker, from a coarse 50 ms tick, into the file task's meta → vitest-ids-reporter → the
// `test-ids-*` artifact; `CI gate` notes a gap over 40 s. Vitest 3.2's worker RPC has a fixed
// 60 s timer: a worker blocked ≥ 60 s fails the run naming no file (trap vitest-worker-blocked-60s).
// One macrotask turn before and after every row (I/O poll included): Vitest gives none between sync
// items, so a file's back-to-back sync rows, or a sync beforeAll and its first row, were one block.
// Uncut: an item's own beforeEach + body + afterEach, and after this afterEach its beforeEach cleanups,
// test.extend fixture teardown and onTestFinished; an afterAll with the next suite's beforeAll; the
// file's import. File-level beforeAll cleanups and fixture teardown run after this afterAll: unrecorded.
// Real clock and timers captured at setup, before any test file runs: fake timers and rifty's
// timer globals replace the globals, not these. Unref'd: invisible to getActiveResourcesInfo.
import timers from 'node:timers';
import { afterAll, afterEach, beforeEach } from 'vitest';

const now = performance.now.bind(performance);
const { setInterval, clearInterval, setImmediate } = timers;
let last = now();
let longest = 0;
const tick = setInterval(() => {
  const t = now();
  longest = Math.max(longest, t - last);
  last = t;
}, 50);
tick.unref();

// Registered first: this beforeEach runs before the file's own (after any beforeAll), this
// afterEach and afterAll after the file's own (stack order).
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
beforeEach(turn);
afterEach(turn);

afterAll((file) => {
  clearInterval(tick);
  longest = Math.max(longest, now() - last);
  Object.assign(file.meta, { loopGapSeconds: Math.round(longest) / 1000 });
});
