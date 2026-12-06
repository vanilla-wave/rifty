import { defineConfig } from '@playwright/test';

/** run-shard.test.ts fixture lane: browserless tests, real Playwright runner. */
export default defineConfig({
  testDir: '.',
  workers: 1,
  retries: 0,
  reporter: 'list',
  outputDir: process.env.FIXTURE_OUTPUT_DIR,
});
