import { appendFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// FIXTURE_REOPTIMIZE: a dep-optimize line lands mid-test, in apps/playground/build/dep-optimize-log.ts's format.
test('c may re-optimize', () => {
  const log = process.env.RIFTY_DEP_OPTIMIZE_LOG;
  if (process.env.FIXTURE_REOPTIMIZE && log) {
    appendFileSync(log, `${Date.now()}\t✨ optimized dependencies changed. reloading\n`);
  }
  expect('c').toBe('c');
});
