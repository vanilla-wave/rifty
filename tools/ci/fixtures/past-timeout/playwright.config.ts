import { defineConfig } from '@playwright/test';

/** test-ids-reporter.test.ts fixture lane: browserless, a 1 s project timeout, one retry. */
export default defineConfig({
  testDir: '.',
  timeout: 1000,
  workers: 1,
  retries: 1,
  reporter: 'list',
  outputDir: process.env.FIXTURE_OUTPUT_DIR,
});
