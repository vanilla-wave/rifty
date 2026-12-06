/**
 * Gate-lane registry wiring (ADR-0584): Playwright configs, the bench, the
 * isolate-host vitest project. Replay unless the caller chose a mode, one miss
 * log per run that the teardown reads, and the native package-manager guard.
 * Config modules re-evaluate in workers; `??=` keeps the main process's values.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Where a native package manager spawned without an explicit registry goes in
 * a replay/record lane: refused at once (port 9, no retries), the URL names the fix.
 */
export const UNSET_NATIVE_REGISTRY =
  'http://127.0.0.1:9/rifty-replay-lane--pass-the-lane-replay-registry-explicitly/';

/**
 * Env a lane gives every child: npm/npx read `npm_config_*`, pnpm 11+ reads
 * only `pnpm_config_*` (yarn is never spawned by a gate test). An explicit
 * `--registry` (or a per-spawn env value) still wins.
 */
export function nativeRegistryGuard(): Record<string, string> {
  return {
    npm_config_registry: UNSET_NATIVE_REGISTRY,
    npm_config_fetch_retries: '0',
    // npm's own version check (off on CI already) is not a request the lane makes.
    npm_config_update_notifier: 'false',
    pnpm_config_registry: UNSET_NATIVE_REGISTRY,
    pnpm_config_fetch_retries: '0',
  };
}

export function registryLaneEnv(env: NodeJS.ProcessEnv = process.env): void {
  env.RIFTY_REGISTRY ??= 'replay';
  env.RIFTY_REGISTRY_MISSES ??= join(
    tmpdir(),
    `rifty-registry-misses-${process.pid}-${Date.now()}.jsonl`,
  );
  if (env.RIFTY_REGISTRY === 'live') return;
  // npm reads its env case-insensitively, last one wins: no inherited variant may outrank the guard.
  for (const key of Object.keys(env)) {
    if (/^p?npm_config_(registry|fetch_retries|update_notifier)$/i.test(key)) delete env[key];
  }
  Object.assign(env, nativeRegistryGuard());
}

export const REGISTRY_TEARDOWN = './tools/registry/src/playwright-teardown.ts';
