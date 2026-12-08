import { test } from '@playwright/test';

// The subject: a sync body holds the worker thread for `ms` (Atomics.wait blocks it), so
// Playwright's timeout timer gets no turn and the test passes past its bound.
const hold = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

test('under its timeout', () => {});

test('a sync body past the project timeout', () => hold(1300));

test('test.setTimeout raises its own timeout over the hold', () => {
  test.setTimeout(3000);
  hold(1300);
});

test('test.setTimeout lowers its own timeout under the hold', () => {
  test.setTimeout(400);
  hold(600);
});

test('test.slow triples its own timeout over the hold', () => {
  test.slow();
  hold(1300);
});

test('test.setTimeout(0): no timeout', () => {
  test.setTimeout(0);
  hold(1300);
});

// Fails (its own throw: `failed`, not `timedOut` — the timer gets no turn) past its timeout.
test('fails past the timeout', () => {
  hold(1300);
  throw new Error('fails, also past the timeout');
});

test('just under its own timeout', () => {
  test.setTimeout(2000);
  hold(1700);
});

test.describe('an afterEach under its own bound', () => {
  test.afterEach(() => hold(800));
  test('a body under the timeout, body + afterEach over it', () => hold(300));
});

// The "After Hooks" step of a group's last test spans the group's afterAll (its own slot, not in
// the test's duration).
test.describe('the last test before an afterAll', () => {
  test.afterAll(() => hold(900));
  test('a body past the timeout, then the afterAll', () => hold(1300));
});

test('skipped', () => {
  test.skip();
  hold(1300);
});
