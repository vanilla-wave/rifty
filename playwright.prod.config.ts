import { defineConfig, devices } from '@playwright/test';
import {
  REGISTRY_REPORTER,
  laneServerTimeout,
  registryLaneEnv,
} from './tools/registry/src/lane-env.ts';

// `/npm-registry` for this lane (ADR-0586): lock — presets open on committed locks
// (`openPresetForLane`); any other registry request is red.
registryLaneEnv('lock', { tier: 'coi' });

/**
 * PRODUCTION-build acceptance config. The default `playwright.config.ts` runs every
 * spec against `pnpm dev` (the Vite DEV server) — so a regression that only
 * surfaces in the PRODUCTION bundle + the deploy's COI headers ships green
 * (the green-checks-but-broken-deploy gap). This config builds the app and
 * serves it with `pnpm preview` (which mirrors the Netlify COOP/COEP headers,
 * see apps/playground/vite.config.ts `preview.headers`), then runs the
 * `tests/e2e-prod/` smoke and full-journey specs against that real artifact.
 */
const port = Number(process.env.RIFTY_PLAYGROUND_PORT ?? 5273);
// CI serves this run's lint-job build (one build per run); `vite preview` refuses a missing dist.
const build =
  process.env.RIFTY_PLAYGROUND_PREBUILT === '1'
    ? ''
    : 'pnpm --filter @riftydev/playground build && ';

export default defineConfig({
  testDir: './tests/e2e-prod',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Fail-fast on CI: the prod suite is serial against a fresh build —
  // stop after 2 failures rather than re-booting the heavy preview artifact.
  maxFailures: process.env.CI ? 2 : undefined,
  reporter: process.env.CI
    ? [
        ['github'],
        ['json', { outputFile: 'playwright-report/prod-results.json' }],
        [REGISTRY_REPORTER],
      ]
    : [['list'], [REGISTRY_REPORTER]],
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `${build}pnpm --filter @riftydev/playground preview`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: laneServerTimeout(240_000),
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
