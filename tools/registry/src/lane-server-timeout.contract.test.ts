/**
 * ADR-0586: a slow registry fails lane start as a named LaneStartError within
 * LANE_START_BUDGET_MS, so every lock-capable lane's webServer must wait longer
 * than that budget — else the same outage reads as "webServer timed out". Every gate lane is
 * `lock` (#654).
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LANE_START_BUDGET_MS, REPO_ROOT } from './registry-mode.ts';

/** Serve no `/npm-registry` route: landing static app and standalone Chromium 108 worker floor lane. */
const NOT_A_REGISTRY_LANE = ['playwright.landing.config.ts', 'playwright.browser-floor.config.ts'];

/** Every root Playwright config is a lane unless excluded above by name, however it wires its registry. */
const configs = readdirSync(REPO_ROOT).filter(
  (file) => /^playwright\..*\.ts$/.test(file) && !NOT_A_REGISTRY_LANE.includes(file),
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

  // Gate lanes install from committed locks (#654: the e2e lane was `live`, a spec resolved fresh).
  // The config's mode shows only when no env names one (`??=`); this worker's is the vitest lane's `live`.
  // The runtime tier its guests run in, declared in the config: the tier its rifty locks are written in.
  const TIER: Record<string, string> = {
    'playwright.browser-unit.config.ts': 'coi',
    'playwright.config.ts': 'coi',
    'playwright.hosted.config.ts': 'coi',
    'playwright.no-coi.config.ts': 'no-coi',
    'playwright.prod.config.ts': 'coi',
  };
  it.each(configs)(
    '%s: a gate lane installs from committed locks (`lock`) of its tier',
    async (file) => {
      const saved = { mode: process.env.RIFTY_REGISTRY, tier: process.env.RIFTY_LANE_TIER };
      Reflect.deleteProperty(process.env, 'RIFTY_REGISTRY');
      Reflect.deleteProperty(process.env, 'RIFTY_LANE_TIER');
      vi.resetModules();
      try {
        await import(join(REPO_ROOT, file));
        expect([process.env.RIFTY_REGISTRY, process.env.RIFTY_LANE_TIER]).toEqual([
          'lock',
          TIER[file],
        ]);
      } finally {
        for (const [key, value] of [
          ['RIFTY_REGISTRY', saved.mode],
          ['RIFTY_LANE_TIER', saved.tier],
        ] as const) {
          if (value === undefined) Reflect.deleteProperty(process.env, key);
          else process.env[key] = value;
        }
      }
    },
  );
});
