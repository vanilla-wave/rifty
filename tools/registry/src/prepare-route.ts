/** Mode from env → a ready route. Lock mode fetches and verifies every requestable lock tarball first (ADR-0586). */
import { type FetchPolicy, collectLockTarballs, prefetchLockTarballs } from './lock-tarballs.ts';
import {
  LANE_LOCK_ROOTS,
  TARBALL_CACHE_DIR,
  readAllowlist,
  registryMode,
  registryUpstream,
} from './registry-mode.ts';
import { type RegistryRoute, createRegistryRoute } from './registry-route.ts';

type Env = Readonly<Record<string, string | undefined>>;

export interface PrepareOverrides {
  readonly lockRoots?: readonly string[];
  readonly cacheDir?: string;
  readonly allowlistPath?: string;
  /** Lane-start network clocks; tests shrink them. */
  readonly fetchPolicy?: FetchPolicy;
}

/** A bad mode, a broken lock or an unreachable tarball fails the server here, not a test. */
export async function prepareRoute(
  env: Env,
  overrides: PrepareOverrides = {},
): Promise<{ route: RegistryRoute; mode: string }> {
  const mode = registryMode(env);
  const upstream = registryUpstream(env);
  const refusalLog = env.RIFTY_REGISTRY_REFUSALS;
  // stderr: Playwright's webServer drops stdout, and the job log must show what was seeded
  if (mode === 'live') {
    console.error(
      '[rifty-registry] live lane: 0 lock tarballs prefetched; every request resolves upstream',
    );
    return { route: createRegistryRoute({ mode, upstream, refusalLog }), mode };
  }
  const cacheDir = overrides.cacheDir ?? TARBALL_CACHE_DIR;
  const tarballs = collectLockTarballs(overrides.lockRoots ?? LANE_LOCK_ROOTS, upstream);
  const { prefetched, fetched, skipped } = await prefetchLockTarballs(
    tarballs,
    upstream,
    cacheDir,
    overrides.fetchPolicy,
  );
  console.error(
    `[rifty-registry] lock lane: ${tarballs.size} lock tarball(s): ${prefetched} prefetched, ${skipped} skipped as native; ${fetched} fetched, the rest cached`,
  );
  const route = createRegistryRoute({
    mode,
    upstream,
    tarballs,
    cacheDir,
    allowlist: readAllowlist(overrides.allowlistPath),
    refusalLog,
  });
  return { route, mode };
}
