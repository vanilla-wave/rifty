import { defineConfig } from '@playwright/test';
import { chromium108ExecutablePath } from './tools/floor-lane/ensure-chromium108.mjs';

/**
 * Blocking Chromium 108 worker-realm floor lane (ADR-0469; manager decision on PR #767).
 * Runs pinned Playwright 1.28.1 `chromium-1033` (Chromium 108.0.5359.29) directly on dedicated
 * worker bundles without going through the manual page-realm SDK harness.
 *
 * Run locally: `pnpm test:browser-floor` (or set `RIFTY_CHROMIUM_108_PATH`).
 */
export default defineConfig({
  testDir: './tests/browser-floor',
  globalSetup: './tools/floor-lane/ensure-chromium108.mjs',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  timeout: 60_000,
  use: {
    browserName: 'chromium',
    headless: true,
    launchOptions: {
      executablePath: chromium108ExecutablePath(),
    },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
