import { defineConfig } from '@playwright/test';

/** run-shard.test.ts fixture lane: browserless tests, real Playwright runner. */
export default defineConfig({
  testDir: '.',
  // FIXTURE_IMPORTS: add a spec whose test is declared in a file it imports.
  testIgnore: process.env.FIXTURE_IMPORTS ? [] : ['d.spec.ts'],
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: process.env.FIXTURE_OUTPUT_DIR,
});
