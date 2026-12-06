/**
 * ADR-0586: a slow registry fails lane start as a named LaneStartError within
 * LANE_START_BUDGET_MS, so every lock-capable lane's webServer must wait longer
 * than that budget — else the same outage reads as "webServer timed out".
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LANE_START_BUDGET_MS, REPO_ROOT } from './registry-mode.ts';

/** Lock-capable: the config names a registry lane mode. */
const configs = readdirSync(REPO_ROOT).filter(
  (file) =>
    /^playwright\..*\.ts$/.test(file) &&
    readFileSync(join(REPO_ROOT, file), 'utf8').includes('registryLaneEnv('),
);

describe('lock-capable Playwright lanes', () => {
  it('finds the five lane configs', () => {
    expect(configs.sort()).toEqual([
      'playwright.browser-unit.config.ts',
      'playwright.config.ts',
      'playwright.hosted.config.ts',
      'playwright.no-coi.config.ts',
      'playwright.prod.config.ts',
    ]);
  });

  it.each(configs)('%s: every webServer timeout exceeds the lane-start budget', async (file) => {
    const config = (await import(join(REPO_ROOT, file))).default as {
      webServer?: { timeout?: number } | { timeout?: number }[];
    };
    const servers = [config.webServer ?? []].flat();
    expect(servers.length).toBeGreaterThan(0);
    for (const server of servers) {
      expect(
        server.timeout ?? 0,
        `${file}: webServer timeout must exceed LANE_START_BUDGET_MS (${LANE_START_BUDGET_MS}) so a slow registry reads as LaneStartError; use laneServerTimeout(bootMs) from tools/registry/src/lane-env.ts`,
      ).toBeGreaterThan(LANE_START_BUDGET_MS);
    }
  });
});
