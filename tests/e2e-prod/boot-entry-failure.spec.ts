import { test } from '@playwright/test';
import { expectEntryFetchFailureIsVisible } from '../e2e/helpers/boot-entry-failure.ts';

test('production build: a failed entry fetch ends in a visible error (#627)', async ({ page }) => {
  test.setTimeout(120_000);
  await expectEntryFetchFailureIsVisible(page);
});
