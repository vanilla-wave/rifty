/**
 * Gate-lane registry wiring (ADR-0584): Playwright configs, the bench, every
 * vitest project. Replay unless the caller chose a mode, one miss
 * log per run that the teardown reads, and the native package-manager guard.
 * Config modules re-evaluate in workers; `??=` keeps the main process's values.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Where a native package manager spawned without an explicit registry goes in
 * a replay/record lane: refused at once (port 9, 100 ms retries), the URL names the fix.
 */
export const UNSET_NATIVE_REGISTRY =
  'http://127.0.0.1:9/rifty-replay-lane--pass-the-lane-replay-registry-explicitly/';

/**
 * Env a lane gives every child: npm/npx read `npm_config_*`, pnpm 11+ reads
 * only `pnpm_config_*` (yarn is never spawned by a gate test). An explicit
 * `--registry` (or a per-spawn env value) still wins; `@scope:registry` from a
 * user `.npmrc` does not lose to it (none on CI).
 */
function nativeRegistryGuard(): Record<string, string> {
  const guard: Record<string, string> = {};
  for (const prefix of ['npm_config_', 'pnpm_config_']) {
    guard[`${prefix}registry`] = UNSET_NATIVE_REGISTRY;
    // Retries kept (record shows the client a transient answer as live would), just fast.
    guard[`${prefix}fetch_retry_mintimeout`] = '100';
    guard[`${prefix}fetch_retry_maxtimeout`] = '100';
  }
  // npm's own version check (off on CI already) is not a request the lane makes.
  guard.npm_config_update_notifier = 'false';
  return guard;
}

const GUARDED =
  /^p?npm_config_(registry|fetch[-_]retr(ies|y[-_]mintimeout|y[-_]maxtimeout)|update[-_]notifier)$/i;

/**
 * Applied once per lane process before any child (Playwright configs, bench,
 * `vitest.workspace.ts` for every vitest project); children inherit it.
 */
export function registryLaneEnv(env: NodeJS.ProcessEnv = process.env): void {
  env.RIFTY_REGISTRY ??= 'replay';
  env.RIFTY_REGISTRY_MISSES ??= join(
    tmpdir(),
    `rifty-registry-misses-${process.pid}-${Date.now()}.jsonl`,
  );
  if (env.RIFTY_REGISTRY === 'live') return;
  // Read case-insensitively (npm: last spelling wins; pnpm: upper case wins): drop every inherited one.
  for (const key of Object.keys(env)) if (GUARDED.test(key)) delete env[key];
  Object.assign(env, nativeRegistryGuard());
}

export const REGISTRY_TEARDOWN = './tools/registry/src/playwright-teardown.ts';
