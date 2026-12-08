import { test } from '@playwright/test';

// Run alone (a red lane): fails by its own throw — `failed`, not `timedOut`: the sync hold gave
// the timer no turn — after running past its timeout.
test('fails past the timeout', () => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1300);
  throw new Error('fails, also past the timeout');
});
