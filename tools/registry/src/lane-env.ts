/**
 * Gate-lane registry wiring (ADR-0586), applied once per lane process before
 * any child (Playwright configs, the bench, the root `vitest.config.ts`): the lane's
 * mode, one refusal log the lane reporter reads, and in lock mode the native
 * package-manager guard. Config modules re-evaluate in workers; `??=` keeps
 * the main process's values.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANE_START_BUDGET_MS, type RegistryMode } from './registry-mode.ts';

/**
 * Where a native package manager spawned without an explicit registry goes in
 * a lock lane: refused at once (port 9, 100 ms retries); the URL names the fix.
 */
export const UNSET_NATIVE_REGISTRY =
  'http://127.0.0.1:9/rifty-lock-lane--pass-the-lane-registry-explicitly/';

/** npm/npx read `npm_config_*`, pnpm 11+ only `pnpm_config_*`; inherited spellings of any case lose. */
const GUARDED =
  /^p?npm_config_(registry|fetch[-_]retr(ies|y[-_]mintimeout|y[-_]maxtimeout)|update[-_]notifier)$/i;

/** The runtime tier a lane's guests run in: the tier its rifty-written locks must be written in. */
export type LaneTier = 'coi' | 'no-coi';

export function registryLaneEnv(
  mode: RegistryMode,
  { tier, env = process.env }: { readonly tier?: LaneTier; readonly env?: NodeJS.ProcessEnv } = {},
): void {
  env.RIFTY_REGISTRY ??= mode;
  // `registryLock` holds a seeded rifty lock to it: a lock of another tier is rewritten on replay.
  if (tier !== undefined) env.RIFTY_LANE_TIER ??= tier;
  if (env.RIFTY_REGISTRY === 'lock' && env.RIFTY_LANE_TIER === undefined) {
    throw new Error('a lock lane names its runtime tier: registryLaneEnv(mode, { tier })');
  }
  // a nightly job that lost either would replay the gate's locks or drop the tagged tests, green
  const nightlyLive = env.RIFTY_REGISTRY === 'live' && env.RIFTY_NIGHTLY === '1';
  if (env.GITHUB_WORKFLOW === 'nightly' && !nightlyLive) {
    throw new Error(
      `nightly workflow needs RIFTY_REGISTRY=live and RIFTY_NIGHTLY=1, got ${JSON.stringify(env.RIFTY_REGISTRY)} / ${JSON.stringify(env.RIFTY_NIGHTLY)}`,
    );
  }
  env.RIFTY_REGISTRY_REFUSALS ??= join(
    tmpdir(),
    `rifty-registry-refusals-${process.pid}-${Date.now()}.jsonl`,
  );
  if (env.RIFTY_REGISTRY !== 'lock') return;
  for (const key of Object.keys(env)) if (GUARDED.test(key)) delete env[key];
  for (const prefix of ['npm_config_', 'pnpm_config_']) {
    env[`${prefix}registry`] = UNSET_NATIVE_REGISTRY;
    env[`${prefix}fetch_retry_mintimeout`] = '100';
    env[`${prefix}fetch_retry_maxtimeout`] = '100';
  }
  env.npm_config_update_notifier = 'false';
}

/** webServer timeout: the lane-start budget (a slow registry fails first, as LaneStartError) + the server's own boot. */
export const laneServerTimeout = (bootMs: number): number => LANE_START_BUDGET_MS + bootMs;

export const REGISTRY_REPORTER = './tools/registry/src/lane-reporter.ts';
/** Absolute: a fixture lane's config sets its own root. */
export const REGISTRY_VITEST_REPORTER = fileURLToPath(
  new URL('./vitest-lane-reporter.ts', import.meta.url),
);

/**
 * Tests whose subject is live resolution (ADR-0586 §What leaves): tagged `@registry-nightly`,
 * out of the gate; the nightly (`RIFTY_NIGHTLY=1`) runs them. `@registry-cold` (one test per
 * from-scratch preset) stays in the gate (on its lock in a lock lane); the nightly runs it live
 * for the cold install.
 */
export function registryNightlyGrepInvert(
  env: NodeJS.ProcessEnv = process.env,
): RegExp | undefined {
  return env.RIFTY_NIGHTLY === '1' ? undefined : /@registry-nightly/;
}
