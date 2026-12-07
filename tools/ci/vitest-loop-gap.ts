// Vitest setup (every project's `setupFiles`): the test file's longest event-loop gap in its
// worker, from a coarse 50 ms tick, into the file task's meta → vitest-ids-reporter → the
// `test-ids-*` artifact; `CI gate` notes a gap over 40 s. Vitest 3.2's worker RPC has a fixed
// 60 s timer: a worker blocked ≥ 60 s fails the run naming no file (trap vitest-worker-blocked-60s).
// Real clock and timers captured at setup, before any test file runs: fake timers and rifty's
// timer globals replace the globals, not these. Unref'd: invisible to getActiveResourcesInfo.
import timers from 'node:timers';
import { afterAll } from 'vitest';

const now = performance.now.bind(performance);
const { setInterval, clearInterval } = timers;
let last = now();
let longest = 0;
const tick = setInterval(() => {
  const t = now();
  longest = Math.max(longest, t - last);
  last = t;
}, 50);
tick.unref();

// Registered first, so it runs after the file's own afterAll hooks (stack order).
afterAll((file) => {
  clearInterval(tick);
  longest = Math.max(longest, now() - last);
  Object.assign(file.meta, { loopGapSeconds: Math.round(longest) / 1000 });
});
