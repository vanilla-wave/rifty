import { defineConfig, devices } from '@playwright/test';
import {
  REGISTRY_REPORTER,
  laneServerTimeout,
  registryLaneEnv,
  registryNightlyGrepInvert,
} from './tools/registry/src/lane-env.ts';

// `/npm-registry` for this lane (ADR-0586): tests install from committed locks.
registryLaneEnv('lock', { tier: 'coi' });

// Overridable so parallel checkouts (git worktrees) can run e2e side by side
// without fighting over the strict default port; `pnpm dev` honours the same
// env (see apps/playground/vite.config.ts).
const port = Number(process.env.RIFTY_PLAYGROUND_PORT ?? 5273);

// Heavy specs cold-boot the TS language-service grandchild (or a fullstack
// server) + fetch large bundles. At CI workers=3 they starved each other ACROSS
// files even with in-file `describe.serial` (d992669b "Serialize CI e2e for TS
// LS stability"), so the whole suite was globally serialized (workers=1) — which
// also serialized ~29 isolated specs that never needed it. Instead we split two
// chromium lanes: `chromium-heavy` runs these serially (run with --workers=1,
// never overlapping), `chromium-light` runs the rest in parallel. CI runs the
// two lanes as separate steps so a heavy cold-boot never contends with the light
// lane (no shared state, no overlap → fidelity preserved). firefox/webkit keep
// the full spec set for the manual cross-browser run.
const HEAVY_SPECS = [
  '**/restore-progress-visibility.spec.ts',
  '**/ts-language-service.spec.ts',
  '**/project-management.spec.ts',
  '**/project-switch.spec.ts',
  '**/fullstack-demo.spec.ts',
  '**/npm-lock-replay.spec.ts',
  // The "Real npm project" tile is a from-scratch React install (71 packages)
  // + dep-optimizer cold boot — far past the light lane's per-test budget.
  '**/react-vite-preset.spec.ts',
  '**/react-vite-build.spec.ts',
  '**/ai-mode.spec.ts',
  '**/preset-deep-link.spec.ts',
  '**/webpack-dev-server.spec.ts',
  // Two cold-registry installs of the vitest 4.1.11 + vite 8.0.16 tree (48 packages).
  '**/npm-override-bare-version.spec.ts',
  // Cold vitest+vite 8 install (rolldown WASI) and 19 real vitest runs.
  '**/vitest-run.spec.ts',
];

export default defineConfig({
  testDir: './tests/e2e',
  grepInvert: registryNightlyGrepInvert(),
  // One throwaway page load after the webServer is up: absorbs the cold dev
  // server's dep-optimize page RELOAD (dev-only), which otherwise lands on the
  // suite's FIRST spec mid-starter-pick and silently drops the pick.
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: true,
  // Lane parallelism is set per invocation, not globally: `chromium-heavy` runs
  // with --workers=1 (package.json `test:e2e:heavy`); `chromium-light` uses
  // Playwright's default worker count (`test:e2e:light`).
  forbidOnly: !!process.env.CI,
  // A flake reds its shard (flake-sentry files it); a retry would turn it green unseen.
  retries: 0,
  // Fail-fast budget on CI: stop a broadly-broken run before it burns every
  // cold-boot cycle, without finishing the whole suite when something is
  // fundamentally broken.
  maxFailures: process.env.CI ? 12 : undefined,
  reporter: process.env.CI
    ? [
        ['html'],
        ['github'],
        ['json', { outputFile: 'playwright-report/coi-results.json' }],
        [REGISTRY_REPORTER],
      ]
    : [['list'], [REGISTRY_REPORTER]],
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'pnpm dev',
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: laneServerTimeout(60_000),
  },
  projects: [
    { name: 'chromium-heavy', testMatch: HEAVY_SPECS, use: { ...devices['Desktop Chrome'] } },
    { name: 'chromium-light', testIgnore: HEAVY_SPECS, use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
